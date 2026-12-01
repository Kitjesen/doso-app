import ExpoModulesCore
import Network
import NetworkExtension
import CoreLocation
import Darwin

private final class WhenInUseGate: NSObject, CLLocationManagerDelegate {
  private let manager = CLLocationManager()
  private var waiter: ((CLAuthorizationStatus) -> Void)?

  func request(_ done: @escaping (CLAuthorizationStatus) -> Void) {
    let status = manager.authorizationStatus
    if status != .notDetermined {
      done(status)
      return
    }
    waiter = done
    manager.delegate = self
    manager.requestWhenInUseAuthorization()
  }

  func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    let status = manager.authorizationStatus
    guard status != .notDetermined else { return }
    let done = waiter
    waiter = nil
    done?(status)
  }
}

private struct LanWifiInfo {
  let selfIp: String
  let prefixLength: Int
  let gatewayIp: String?
}

private struct ProbeTarget {
  let host: String
  let source: String
  let isSeed: Bool
}

private enum TcpProbeResult {
  case open
  case refused
  case unreachable
}

private struct RawHttpResponse {
  let statusCode: Int
  let body: String
}

private final class LanDiscoverySession {
  let promise: Promise
  let lock = NSLock()
  var browser: NWBrowser?
  var browserActive = false
  var activeConnections: [NWConnection] = []
  var timeoutWorkItem: DispatchWorkItem?
  var earlyFinishWorkItem: DispatchWorkItem?
  var finished = false
  var robotsByKey: [String: [String: Any?]] = [:]

  init(promise: Promise) {
    self.promise = promise
  }

  func snapshotRobots() -> [[String: Any?]] {
    return Array(robotsByKey.values)
  }
}

public class RobotWifiModule: Module {
  private static let lanServiceType = "_doso-robot._tcp"
  private static let robotHotspotHost = "192.168.50.1"
  private static let defaultLanTimeoutMs = 5_000
  private static let minLanTimeoutMs = 1_500
  private static let maxLanTimeoutMs = 8_000
  private static let mdnsGraceAfterProbeMs = 600
  private static let lanBrainstemPort: UInt16 = 13145
  private static let lanOtaPort: UInt16 = 13147
  private static let lanHealthPort: UInt16 = 5054
  private static let lanProbeTimeoutMs = 450
  private static let lanHttpConnectTimeoutMs = 600
  private static let lanHttpReadTimeoutMs = 800
  private static let lanProbeConcurrency = 64
  private static let maxHttpBodyBytes = 32_768
  private static let maxDiscoveredServices = 32
  private static let maxSeedHosts = 16
  private static let maxTxtChars = 64

  private let location = WhenInUseGate()
  private let sessionLock = NSLock()
  private let lanQueue = DispatchQueue(label: "com.doso.robotwifi.lan", qos: .userInitiated, attributes: .concurrent)
  private let browserQueue = DispatchQueue(label: "com.doso.robotwifi.browser", qos: .userInitiated)
  private var destroyed = false
  private var joinedSsid: String?
  private var joinInFlight = false
  private var joinGeneration = 0
  private var activeLanSession: LanDiscoverySession?

  public func definition() -> ModuleDefinition {
    Name("RobotWifi")
    Events("onLanRobotFound")

    // iOS does not expose a public nearby-SSID scan API for third-party apps.
    AsyncFunction("readCurrentSsid") { (promise: Promise) in
      DispatchQueue.main.async {
        self.location.request { status in
          switch status {
          case .authorizedAlways, .authorizedWhenInUse:
            NEHotspotNetwork.fetchCurrent { network in
              promise.resolve(network?.ssid)
            }
          case .denied, .restricted:
            promise.reject("permission_blocked", "permission_blocked")
          default:
            promise.reject("permission_denied", "permission_denied")
          }
        }
      }
    }

    AsyncFunction("joinedHotspotSsid") { () -> String? in
      return self.joinedSsid
    }

    AsyncFunction("joinKnownSsid") { (ssid: String, passphrase: String?, promise: Promise) in
      let clean = ssid.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !clean.isEmpty, clean.count <= 32 else {
        promise.reject("join_failed", "join_failed")
        return
      }
      let cleanPass = passphrase?.trimmingCharacters(in: .whitespacesAndNewlines)
      let effectivePass = (cleanPass?.isEmpty == false) ? cleanPass : nil
      if let pass = effectivePass, (pass.count < 8 || pass.count > 63) {
        promise.reject("invalid_passphrase", "invalid_passphrase")
        return
      }
      self.releaseJoinedNetwork()
      let generation = self.joinGeneration
      self.joinInFlight = true
      let configuration: NEHotspotConfiguration
      if let pass = effectivePass {
        configuration = NEHotspotConfiguration(ssid: clean, passphrase: pass, isWEP: false)
      } else {
        configuration = NEHotspotConfiguration(ssid: clean)
      }
      configuration.joinOnce = true
      NEHotspotConfigurationManager.shared.apply(configuration) { error in
        self.joinInFlight = false
        if generation != self.joinGeneration {
          NEHotspotConfigurationManager.shared.removeConfiguration(forSSID: clean)
          promise.resolve("cancelled")
          return
        }
        if let error = error as NSError? {
          if error.domain == NEHotspotConfigurationErrorDomain {
            if error.code == NEHotspotConfigurationError.alreadyAssociated.rawValue {
              self.joinedSsid = clean
              promise.resolve("already")
              return
            }
            if error.code == NEHotspotConfigurationError.userDenied.rawValue {
              promise.resolve("cancelled")
              return
            }
          }
          promise.reject("join_failed", "join_failed")
          return
        }
        self.joinedSsid = clean
        promise.resolve("joined")
      }
    }

    AsyncFunction("releaseJoinedNetwork") {
      self.releaseJoinedNetwork()
    }

    AsyncFunction("discoverLanRobots") { (timeoutMs: Int?, seedHosts: [String]?, promise: Promise) in
      self.discoverLanRobots(timeoutMs: timeoutMs, seedHosts: seedHosts, promise: promise)
    }

    AsyncFunction("stopLanDiscovery") {
      self.stopLanDiscovery(deliverResult: true)
    }

    OnDestroy {
      self.destroyed = true
      self.releaseJoinedNetwork()
      self.stopLanDiscovery(deliverResult: false)
    }
  }

  private func releaseJoinedNetwork() {
    let ssid = joinedSsid
    let inFlight = joinInFlight
    guard ssid != nil || inFlight else { return }
    joinGeneration += 1
    joinInFlight = false
    joinedSsid = nil
    if let ssid {
      NEHotspotConfigurationManager.shared.removeConfiguration(forSSID: ssid)
    }
  }

  private func discoverLanRobots(timeoutMs: Int?, seedHosts: [String]?, promise: Promise) {
    if destroyed {
      promise.reject("discovery_failed", "discovery_failed")
      return
    }
    stopLanDiscovery(deliverResult: true)

    let clampedTimeout = min(
      Self.maxLanTimeoutMs,
      max(Self.minLanTimeoutMs, timeoutMs ?? Self.defaultLanTimeoutMs)
    )

    let session = LanDiscoverySession(promise: promise)
    sessionLock.lock()
    if destroyed {
      sessionLock.unlock()
      return
    }
    activeLanSession = session
    sessionLock.unlock()

    let timeoutItem = DispatchWorkItem { [weak self, weak session] in
      guard let self, let session else { return }
      self.finishLanSession(session, errorCode: nil, timedOut: true, deliver: true)
    }
    session.lock.lock()
    session.timeoutWorkItem = timeoutItem
    session.lock.unlock()
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(clampedTimeout), execute: timeoutItem)

    startBonjourBrowse(session: session)

    let lanWifi = activeWifiLanInfo()
    let seeds = sanitizeSeedHosts(seedHosts, selfIp: lanWifi?.selfIp)
    let targets = buildProbeTargets(lanWifi: lanWifi, seedHosts: seeds)
    if !targets.isEmpty {
      startLanProbe(targets: targets, session: session)
    }
  }

  private func stopLanDiscovery(deliverResult: BooleanLike) {
    sessionLock.lock()
    let current = activeLanSession
    sessionLock.unlock()
    guard let current else { return }
    finishLanSession(current, errorCode: nil, timedOut: false, deliver: deliverResult)
  }

  private typealias BooleanLike = Bool

  private func finishLanSession(
    _ session: LanDiscoverySession,
    errorCode: String?,
    timedOut: Bool,
    deliver: Bool
  ) {
    session.lock.lock()
    if session.finished {
      session.lock.unlock()
      return
    }
    session.finished = true
    session.browserActive = false
    let browserToStop = session.browser
    session.browser = nil
    let connectionsToStop = session.activeConnections
    session.activeConnections.removeAll()
    let timeoutItem = session.timeoutWorkItem
    session.timeoutWorkItem = nil
    let earlyItem = session.earlyFinishWorkItem
    session.earlyFinishWorkItem = nil
    let robots = session.snapshotRobots()
    session.lock.unlock()

    sessionLock.lock()
    if activeLanSession === session {
      activeLanSession = nil
    }
    sessionLock.unlock()

    timeoutItem?.cancel()
    earlyItem?.cancel()
    browserToStop?.cancel()
    for conn in connectionsToStop {
      conn.cancel()
    }

    guard deliver, !destroyed else { return }
    if let errorCode {
      session.promise.reject(errorCode, errorCode)
    } else {
      session.promise.resolve([
        "robots": robots,
        "timedOut": timedOut,
      ])
    }
  }

  // MARK: - Bonjour (NWBrowser) Discovery

  private func startBonjourBrowse(session: LanDiscoverySession) {
    let params = NWParameters.tcp
    params.includePeerToPeer = true
    let browser = NWBrowser(
      for: .bonjourWithTXTRecord(type: Self.lanServiceType, domain: nil),
      using: params
    )

    session.lock.lock()
    if session.finished {
      session.lock.unlock()
      return
    }
    session.browser = browser
    session.browserActive = true
    session.lock.unlock()

    browser.stateUpdateHandler = { [weak session] state in
      guard let session else { return }
      if case .failed(_) = state {
        session.lock.lock()
        session.browserActive = false
        session.lock.unlock()
        browser.cancel()
      }
    }

    browser.browseResultsChangedHandler = { [weak self, weak session] results, _ in
      guard let self, let session else { return }
      for result in results {
        self.resolveBonjourResult(result, session: session)
      }
    }

    browser.start(queue: browserQueue)
  }

  private func resolveBonjourResult(_ result: NWBrowser.Result, session: LanDiscoverySession) {
    session.lock.lock()
    let stopped = session.finished || self.destroyed
    session.lock.unlock()
    if stopped { return }

    var serviceName = ""
    if case let .service(name, _, _, _) = result.endpoint {
      serviceName = sanitizeText(name) ?? ""
    }

    var txtMap: [String: String] = [:]
    if case let .bonjour(txtRecord) = result.metadata {
      for key in ["v", "id", "name", "model", "ver", "fw", "ap", "vport", "transport", "ota"] {
        if let value = extractTxtValue(txtRecord, key: key) {
          txtMap[key] = value
        }
      }
    }

    let conn = NWConnection(to: result.endpoint, using: .tcp)
    session.lock.lock()
    if session.finished {
      session.lock.unlock()
      return
    }
    session.activeConnections.append(conn)
    session.lock.unlock()

    let settled = NSLock()
    var resolved = false

    func finishResolve(_ host: String?, _ port: Int?) {
      settled.lock()
      if resolved {
        settled.unlock()
        return
      }
      resolved = true
      settled.unlock()
      conn.cancel()

      guard let host, let port, isRfc1918Ipv4(host), (1...65535).contains(port) else { return }
      let apSsid = sanitizeText(txtMap["ap"])
      let firmwareVersion = normalizeVersion(txtMap["ver"] ?? txtMap["fw"])
      let videoPort = txtMap["vport"].flatMap { Int($0) }.flatMap { (1...65535).contains($0) ? $0 : nil }
      let otaPort = txtMap["ota"].flatMap { Int($0) }.flatMap { (1...65535).contains($0) ? $0 : nil }
      let record: [String: Any?] = [
        "host": host,
        "port": port,
        "serviceName": serviceName,
        "robotId": sanitizeText(txtMap["id"]),
        "displayName": sanitizeText(txtMap["name"]),
        "model": sanitizeText(txtMap["model"]),
        "firmwareVersion": firmwareVersion,
        "hotspotSsid": apSsid,
        "apSsid": apSsid,
        "videoPort": videoPort,
        "transport": sanitizeText(txtMap["transport"]),
        "version": sanitizeText(txtMap["v"]),
        "brainstemReachable": true,
        "otaReachable": otaPort != nil,
        "source": "mdns",
      ]
      self.upsertLanRobot(session: session, key: "\(host):\(port)", record: record)
    }

    conn.stateUpdateHandler = { state in
      switch state {
      case .ready:
        if let remote = conn.currentPath?.remoteEndpoint,
           case let .hostPort(host, port) = remote,
           case let .ipv4(ipv4) = host {
          let bytes = ipv4.rawValue
          if bytes.count == 4 {
            let ip = "\(bytes[0]).\(bytes[1]).\(bytes[2]).\(bytes[3])"
            finishResolve(ip, Int(port.rawValue))
            return
          }
        }
        finishResolve(nil, nil)
      case .failed(_), .cancelled:
        finishResolve(nil, nil)
      default:
        break
      }
    }

    conn.start(queue: browserQueue)
    browserQueue.asyncAfter(deadline: .now() + .milliseconds(1_200)) {
      finishResolve(nil, nil)
    }
  }

  private func extractTxtValue(_ record: NWTXTRecord, key: String) -> String? {
    guard let entry = record.getEntry(for: key) else { return nil }
    switch entry {
    case .string(let value):
      return sanitizeText(value)
    case .data(let data):
      let bounded = data.prefix(256)
      guard let text = String(data: bounded, encoding: .utf8) else { return nil }
      return sanitizeText(text)
    default:
      return nil
    }
  }

  // MARK: - Wi-Fi Interface & Subnet Probe

  private func activeWifiLanInfo() -> LanWifiInfo? {
    var ifaddrPtr: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&ifaddrPtr) == 0, let first = ifaddrPtr else { return nil }
    defer { freeifaddrs(ifaddrPtr) }

    var fallback: LanWifiInfo?
    var cursor: UnsafeMutablePointer<ifaddrs>? = first
    while let ptr = cursor {
      let ifa = ptr.pointee
      cursor = ifa.ifa_next

      guard let addrPtr = ifa.ifa_addr, addrPtr.pointee.sa_family == UInt8(AF_INET) else { continue }
      let flags = Int32(ifa.ifa_flags)
      guard (flags & IFF_UP) != 0, (flags & IFF_LOOPBACK) == 0 else { continue }

      let name = String(cString: ifa.ifa_name)
      guard name == "en0" || name.hasPrefix("en") else { continue }

      let sin = addrPtr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee }
      let ipHostOrder = UInt32(bigEndian: sin.sin_addr.s_addr)
      let selfIp = ipv4String(from: ipHostOrder)
      guard isRfc1918Ipv4(selfIp) else { continue }

      var prefixLength = 24
      if let maskPtr = ifa.ifa_netmask, maskPtr.pointee.sa_family == UInt8(AF_INET) {
        let maskSin = maskPtr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee }
        let maskHostOrder = UInt32(bigEndian: maskSin.sin_addr.s_addr)
        let bits = maskHostOrder.nonzeroBitCount
        if bits >= 1 && bits <= 30 {
          prefixLength = bits
        }
      }

      let effectivePrefix = max(24, min(30, prefixLength))
      let mask = UInt32.max << UInt32(32 - effectivePrefix)
      let gatewayVal = (ipHostOrder & mask) + 1
      let gwStr = gatewayVal != ipHostOrder ? ipv4String(from: gatewayVal) : nil
      let info = LanWifiInfo(selfIp: selfIp, prefixLength: prefixLength, gatewayIp: gwStr)

      if name == "en0" {
        return info
      }
      if fallback == nil {
        fallback = info
      }
    }
    return fallback
  }

  private func sanitizeSeedHosts(_ seedHosts: [String]?, selfIp: String?) -> [String] {
    guard let seedHosts, !seedHosts.isEmpty else { return [] }
    var seen = Set<String>()
    var out: [String] = []
    for raw in seedHosts {
      let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      if clean == selfIp { continue }
      if isRfc1918Ipv4(clean), seen.insert(clean).inserted {
        out.append(clean)
        if out.count >= Self.maxSeedHosts { break }
      }
    }
    return out
  }

  private func buildProbeTargets(lanWifi: LanWifiInfo?, seedHosts: [String]) -> [ProbeTarget] {
    var targets: [ProbeTarget] = []
    var seen = Set<String>()
    if let selfIp = lanWifi?.selfIp {
      seen.insert(selfIp)
    }

    for seed in seedHosts {
      if seen.insert(seed).inserted {
        targets.append(ProbeTarget(host: seed, source: "recent", isSeed: true))
      }
    }
    if let lanWifi {
      if seen.insert(Self.robotHotspotHost).inserted {
        targets.append(ProbeTarget(host: Self.robotHotspotHost, source: "probe", isSeed: true))
      }
      if let gw = lanWifi.gatewayIp, seen.insert(gw).inserted {
        targets.append(ProbeTarget(host: gw, source: "probe", isSeed: true))
      }
      for host in buildSubnetTargets(selfIp: lanWifi.selfIp, rawPrefixLength: lanWifi.prefixLength) {
        if seen.insert(host).inserted {
          targets.append(ProbeTarget(host: host, source: "probe", isSeed: false))
        }
      }
    }
    return targets
  }

  private func buildSubnetTargets(selfIp: String, rawPrefixLength: Int) -> [String] {
    guard let selfVal = ipv4Value(from: selfIp) else { return [] }
    let effectivePrefix = (1...30).contains(rawPrefixLength) ? max(24, rawPrefixLength) : 24
    let hostBits = UInt32(32 - effectivePrefix)
    let mask = UInt32.max << hostBits
    let network = selfVal & mask
    let broadcast = network | ~mask
    guard broadcast > network + 1 else { return [] }

    var out: [String] = []
    var ip = network + 1
    while ip < broadcast {
      if ip != selfVal {
        let candidate = ipv4String(from: ip)
        if isRfc1918Ipv4(candidate) {
          out.append(candidate)
        }
      }
      ip += 1
    }
    return out
  }

  private func startLanProbe(targets: [ProbeTarget], session: LanDiscoverySession) {
    let semaphore = DispatchSemaphore(value: Self.lanProbeConcurrency)
    let group = DispatchGroup()

    lanQueue.async { [weak self, weak session] in
      guard let self, let session else { return }
      for target in targets {
        session.lock.lock()
        let stopped = session.finished || self.destroyed
        session.lock.unlock()
        if stopped { break }

        semaphore.wait()
        group.enter()
        self.lanQueue.async { [weak self, weak session] in
          defer {
            semaphore.signal()
            group.leave()
          }
          guard let self, let session else { return }
          session.lock.lock()
          let cancelled = session.finished || self.destroyed
          session.lock.unlock()
          if cancelled { return }

          let brainstem = self.tryTcpConnect(host: target.host, port: Self.lanBrainstemPort, timeoutMs: Self.lanProbeTimeoutMs)
          let otaOpen: Bool
          if brainstem == .open {
            otaOpen = false
          } else if brainstem == .refused || target.isSeed {
            otaOpen = self.tryTcpConnect(host: target.host, port: Self.lanOtaPort, timeoutMs: Self.lanProbeTimeoutMs) == .open
          } else {
            otaOpen = false
          }

          if brainstem == .open || otaOpen {
            session.lock.lock()
            let done = session.finished || self.destroyed
            session.lock.unlock()
            if done { return }
            if let enriched = self.enrichProbedRobot(
              host: target.host,
              brainstemOpen: brainstem == .open,
              otaTcpOpen: otaOpen,
              source: target.source
            ) {
              self.upsertLanRobot(
                session: session,
                key: "\(target.host):\(Int(Self.lanBrainstemPort))",
                record: enriched
              )
            }
          }
        }
      }

      group.notify(queue: DispatchQueue.main) { [weak self, weak session] in
        guard let self, let session else { return }
        session.lock.lock()
        if session.finished || self.destroyed || session.earlyFinishWorkItem != nil {
          session.lock.unlock()
          return
        }
        let delayMs = session.browserActive ? Self.mdnsGraceAfterProbeMs : 0
        let earlyItem = DispatchWorkItem { [weak self, weak session] in
          guard let self, let session else { return }
          self.finishLanSession(session, errorCode: nil, timedOut: false, deliver: true)
        }
        session.earlyFinishWorkItem = earlyItem
        session.lock.unlock()
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delayMs), execute: earlyItem)
      }
    }
  }

  // MARK: - Raw POSIX TCP Probe & HTTP Metadata Enrichment

  private func openTcpSocket(host: String, port: UInt16, connectTimeoutMs: Int, readTimeoutMs: Int) -> (Int32, TcpProbeResult) {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    if fd < 0 { return (-1, .unreachable) }

    var noSigPipe: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size))

    let origFlags = fcntl(fd, F_GETFL, 0)
    if origFlags < 0 || fcntl(fd, F_SETFL, origFlags | O_NONBLOCK) < 0 {
      close(fd)
      return (-1, .unreachable)
    }

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    if inet_pton(AF_INET, host, &addr.sin_addr) != 1 {
      close(fd)
      return (-1, .unreachable)
    }

    let connectRes = withUnsafePointer(to: &addr) { ptr in
      ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { saPtr in
        Darwin.connect(fd, saPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }

    if connectRes != 0 {
      let err = errno
      if err == ECONNREFUSED {
        close(fd)
        return (-1, .refused)
      }
      if err != EINPROGRESS {
        close(fd)
        return (-1, .unreachable)
      }
      var pfd = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
      let ready = poll(&pfd, 1, Int32(connectTimeoutMs))
      if ready <= 0 {
        close(fd)
        return (-1, .unreachable)
      }
      var soError: Int32 = 0
      var len = socklen_t(MemoryLayout<Int32>.size)
      if getsockopt(fd, SOL_SOCKET, SO_ERROR, &soError, &len) != 0 || soError != 0 {
        close(fd)
        return (-1, soError == ECONNREFUSED ? .refused : .unreachable)
      }
    }

    _ = fcntl(fd, F_SETFL, origFlags)
    if readTimeoutMs > 0 {
      var tv = timeval(tv_sec: readTimeoutMs / 1000, tv_usec: __darwin_suseconds_t((readTimeoutMs % 1000) * 1000))
      setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
      setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
    }
    return (fd, .open)
  }

  private func tryTcpConnect(host: String, port: UInt16, timeoutMs: Int) -> TcpProbeResult {
    let (fd, result) = openTcpSocket(host: host, port: port, connectTimeoutMs: timeoutMs, readTimeoutMs: 0)
    if fd >= 0 {
      close(fd)
    }
    return result
  }

  private func httpGetOverSocket(host: String, port: UInt16, path: String) -> RawHttpResponse? {
    guard isRfc1918Ipv4(host) else { return nil }
    let (fd, status) = openTcpSocket(
      host: host,
      port: port,
      connectTimeoutMs: Self.lanHttpConnectTimeoutMs,
      readTimeoutMs: Self.lanHttpReadTimeoutMs
    )
    guard fd >= 0, status == .open else { return nil }
    defer { close(fd) }

    let request = "GET \(path) HTTP/1.1\r\nHost: \(host):\(port)\r\nAccept: application/json\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n"
    let reqData = Array(request.utf8)
    var sent = 0
    while sent < reqData.count {
      let n = reqData.withUnsafeBytes { buf in
        Darwin.send(fd, buf.baseAddress!.advanced(by: sent), reqData.count - sent, 0)
      }
      if n <= 0 { return nil }
      sent += n
    }

    var raw = Data()
    var buffer = [UInt8](repeating: 0, count: 4096)
    let maxTotal = Self.maxHttpBodyBytes + 16_384
    while raw.count < maxTotal {
      let n = Darwin.recv(fd, &buffer, min(buffer.count, maxTotal - raw.count), 0)
      if n <= 0 { break }
      raw.append(buffer, count: n)
    }

    let separator = Data([0x0D, 0x0A, 0x0D, 0x0A])
    guard let headerEnd = raw.range(of: separator),
          let headerText = String(data: raw.subdata(in: 0..<headerEnd.lowerBound), encoding: .isoLatin1) else {
      return nil
    }
    let lines = headerText.components(separatedBy: "\r\n").filter { !$0.isEmpty }
    guard let statusLine = lines.first else { return nil }
    let statusParts = statusLine.split(separator: " ")
    guard statusParts.count >= 2, let statusCode = Int(statusParts[1]) else { return nil }

    let isChunked = lines.dropFirst().contains { line in
      line.lowercased().hasPrefix("transfer-encoding:") && line.lowercased().contains("chunked")
    }
    let bodySlice = raw.subdata(in: headerEnd.upperBound..<raw.count)
    let bodyData = isChunked ? decodeChunkedBody(bodySlice) : bodySlice.prefix(Self.maxHttpBodyBytes)
    let bodyText = String(data: bodyData, encoding: .utf8) ?? ""
    return RawHttpResponse(statusCode: statusCode, body: bodyText)
  }

  private func decodeChunkedBody(_ data: Data) -> Data {
    var result = Data()
    var index = data.startIndex
    let crlf = Data([0x0D, 0x0A])
    while index < data.endIndex && result.count < Self.maxHttpBodyBytes {
      guard let lineEnd = data.range(of: crlf, in: index..<data.endIndex) else { break }
      let sizeStr = (String(data: data.subdata(in: index..<lineEnd.lowerBound), encoding: .isoLatin1) ?? "")
        .split(separator: ";").first.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? ""
      guard let chunkSize = Int(sizeStr, radix: 16), chunkSize > 0 else { break }
      let chunkStart = lineEnd.upperBound
      let chunkEnd = min(data.endIndex, chunkStart + chunkSize)
      let remaining = Self.maxHttpBodyBytes - result.count
      result.append(data.subdata(in: chunkStart..<min(chunkEnd, chunkStart + remaining)))
      index = min(data.endIndex, chunkEnd + 2)
    }
    return result
  }

  private func enrichProbedRobot(
    host: String,
    brainstemOpen: Bool,
    otaTcpOpen: Bool,
    source: String
  ) -> [String: Any?]? {
    var robotId: String?
    var model: String?
    var firmwareVersion: String?
    var otaConfirmed = false
    var healthConfirmed = false

    if let otaRes = httpGetOverSocket(host: host, port: Self.lanOtaPort, path: "/v1/ota/status") {
      if otaRes.statusCode == 200,
         let data = otaRes.body.data(using: .utf8),
         let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         let profile = obj["profile"] as? [String: Any] {
        otaConfirmed = true
        robotId = sanitizeText(profile["deviceId"] as? String)
        model = sanitizeText(profile["model"] as? String)
        firmwareVersion = normalizeVersion(
          (profile["currentVersion"] as? String) ?? (profile["brainstemVersion"] as? String)
        )
      } else if (otaRes.statusCode == 401 || otaRes.statusCode == 403)
        && (otaRes.body.lowercased().contains("ota") || otaRes.body.contains("lanDirectOta")) {
        otaConfirmed = true
      }
    }

    if otaTcpOpen && !otaConfirmed,
       let otaHealth = httpGetOverSocket(host: host, port: Self.lanOtaPort, path: "/health"),
       otaHealth.statusCode == 200,
       let data = otaHealth.body.data(using: .utf8),
       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
      let service = (obj["service"] as? String)?.lowercased()
      if service == "doso-ota" || obj["lanDirectOta"] != nil {
        otaConfirmed = true
      }
    }

    if !otaConfirmed || firmwareVersion == nil,
       let bsRes = httpGetOverSocket(host: host, port: Self.lanHealthPort, path: "/health"),
       (bsRes.statusCode == 200 || bsRes.statusCode == 503),
       let data = bsRes.body.data(using: .utf8),
       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
      let isBrainstemHealth = obj["brainstem_ready"] != nil
        || obj["cms_state"] != nil
        || obj["motor_output_enabled"] != nil
        || obj["boot_id"] != nil
      if isBrainstemHealth {
        healthConfirmed = true
        if firmwareVersion == nil {
          firmwareVersion = normalizeVersion((obj["version"] as? String) ?? (obj["release_id"] as? String))
        }
      }
    }

    let brainstemReachable = brainstemOpen || healthConfirmed
    if !brainstemReachable && !otaConfirmed {
      return nil
    }

    let displayName = buildDisplayName(robotId: robotId, model: model)
    return [
      "host": host,
      "port": Int(Self.lanBrainstemPort),
      "serviceName": "",
      "robotId": robotId,
      "displayName": displayName,
      "model": model,
      "firmwareVersion": firmwareVersion,
      "hotspotSsid": nil,
      "apSsid": nil,
      "videoPort": nil,
      "transport": nil,
      "version": firmwareVersion,
      "brainstemReachable": brainstemReachable,
      "otaReachable": otaConfirmed,
      "source": source,
    ]
  }

  // MARK: - Deduplication & Streaming Events

  private func upsertLanRobot(session: LanDiscoverySession, key: String, record: [String: Any?]) {
    session.lock.lock()
    if session.finished || destroyed {
      session.lock.unlock()
      return
    }
    let toEmit: [String: Any?]?
    if let existing = session.robotsByKey[key] {
      let merged = mergeLanRobotRecord(existing: existing, incoming: record)
      session.robotsByKey[key] = merged
      toEmit = merged
    } else if session.robotsByKey.count < Self.maxDiscoveredServices {
      session.robotsByKey[key] = record
      toEmit = record
    } else {
      toEmit = nil
    }
    session.lock.unlock()

    if let toEmit {
      DispatchQueue.main.async { [weak self, weak session] in
        guard let self, let session, !self.destroyed else { return }
        session.lock.lock()
        let finished = session.finished
        session.lock.unlock()
        if finished { return }
        self.sendEvent("onLanRobotFound", toEmit)
      }
    }
  }

  private func mergeLanRobotRecord(existing: [String: Any?], incoming: [String: Any?]) -> [String: Any?] {
    let preferIncoming = metadataScore(incoming) > metadataScore(existing)
    let primary = preferIncoming ? incoming : existing
    let secondary = preferIncoming ? existing : incoming

    func pickString(_ key: String) -> String? {
      if let a = primary[key] as? String, !a.isEmpty { return a }
      if let b = secondary[key] as? String, !b.isEmpty { return b }
      return nil
    }

    let apSsid = pickString("hotspotSsid") ?? pickString("apSsid")
    let existingSource = existing["source"] as? String
    let incomingSource = incoming["source"] as? String
    let source: String
    if existingSource == "recent" || incomingSource == "recent" {
      source = "recent"
    } else if existingSource == "mdns" || incomingSource == "mdns" {
      source = "mdns"
    } else {
      source = incomingSource ?? existingSource ?? "probe"
    }

    return [
      "host": primary["host"] ?? existing["host"] ?? "",
      "port": primary["port"] ?? existing["port"] ?? Int(Self.lanBrainstemPort),
      "serviceName": pickString("serviceName") ?? "",
      "robotId": pickString("robotId"),
      "displayName": pickString("displayName"),
      "model": pickString("model"),
      "firmwareVersion": pickString("firmwareVersion"),
      "hotspotSsid": apSsid,
      "apSsid": apSsid,
      "videoPort": primary["videoPort"] ?? secondary["videoPort"] ?? nil,
      "transport": pickString("transport"),
      "version": pickString("version"),
      "brainstemReachable": (existing["brainstemReachable"] as? Bool == true) || (incoming["brainstemReachable"] as? Bool == true),
      "otaReachable": (existing["otaReachable"] as? Bool == true) || (incoming["otaReachable"] as? Bool == true),
      "source": source,
    ]
  }

  private func metadataScore(_ record: [String: Any?]) -> Int {
    var score = 0
    if record["robotId"] as? String != nil { score += 2 }
    if record["displayName"] as? String != nil { score += 2 }
    if record["model"] as? String != nil { score += 2 }
    if record["firmwareVersion"] as? String != nil { score += 2 }
    if record["hotspotSsid"] as? String != nil || record["apSsid"] as? String != nil { score += 1 }
    if record["videoPort"] as? Int != nil { score += 1 }
    if record["transport"] as? String != nil { score += 1 }
    if record["version"] as? String != nil { score += 1 }
    if let svc = record["serviceName"] as? String, !svc.isEmpty { score += 1 }
    if record["otaReachable"] as? Bool == true { score += 1 }
    return score
  }

  // MARK: - Helpers

  private func ipv4Value(from host: String) -> UInt32? {
    let parts = host.split(separator: ".")
    guard parts.count == 4 else { return nil }
    var value: UInt32 = 0
    for part in parts {
      guard let octet = UInt32(part), octet <= 255 else { return nil }
      value = (value << 8) | octet
    }
    return value
  }

  private func ipv4String(from value: UInt32) -> String {
    return "\((value >> 24) & 0xFF).\((value >> 16) & 0xFF).\((value >> 8) & 0xFF).\(value & 0xFF)"
  }

  private func isRfc1918Ipv4(_ host: String) -> Bool {
    let parts = host.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 4 else { return false }
    var octets: [Int] = []
    for part in parts {
      guard !part.isEmpty, part.count <= 3 else { return false }
      if part.count > 1 && part.first == "0" { return false }
      guard let val = Int(part), (0...255).contains(val) else { return false }
      octets.append(val)
    }
    return octets[0] == 10
      || (octets[0] == 172 && (16...31).contains(octets[1]))
      || (octets[0] == 192 && octets[1] == 168)
  }

  private func sanitizeText(_ raw: String?) -> String? {
    guard let raw else { return nil }
    var out = ""
    for scalar in raw.unicodeScalars {
      if scalar.value == 0xFFFD || scalar.value < 0x20 || scalar.value == 0x7F { continue }
      if out.isEmpty && CharacterSet.whitespacesAndNewlines.contains(scalar) { continue }
      out.unicodeScalars.append(scalar)
      if out.count >= Self.maxTxtChars { break }
    }
    let trimmed = out.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }

  private func normalizeVersion(_ raw: String?) -> String? {
    guard var clean = sanitizeText(raw) else { return nil }
    if clean.hasPrefix("v") || clean.hasPrefix("V") {
      clean.removeFirst()
    }
    let trimmed = clean.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }

  private func buildDisplayName(robotId: String?, model: String?) -> String? {
    if let robotId, UUID(uuidString: robotId) == nil {
      return robotId
    }
    if let model, let robotId {
      let suffix = String(robotId.replacingOccurrences(of: "-", with: "").suffix(4)).uppercased()
      return sanitizeText("\(model)-\(suffix)")
    }
    return model
  }
}
