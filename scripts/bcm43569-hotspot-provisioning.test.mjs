import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const fixScriptPath = path.join(repoRoot, "iot", "robot-provisioning", "fix-bcm43569-hotspot.sh");
const provisionScriptPath = path.join(repoRoot, "iot", "robot-provisioning", "provision-robot-dog.sh");
const watchdogScriptPath = path.join(repoRoot, "iot", "robot-provisioning", "configs", "doso-hotspot-watchdog.sh");
const watchdogServicePath = path.join(repoRoot, "iot", "robot-provisioning", "configs", "doso-hotspot-watchdog.service");
const watchdogTimerPath = path.join(repoRoot, "iot", "robot-provisioning", "configs", "doso-hotspot-watchdog.timer");
const selfLoopHookPath = path.join(repoRoot, "iot", "robot-provisioning", "configs", "99-doso-prevent-self-loop");
const provisioningReadmePath = path.join(repoRoot, "iot", "robot-provisioning", "README.md");
const runbookPath = path.join(repoRoot, "docs", "runbooks", "ROBOT_DOG_STANDARD_PROVISIONING.md");

const fixScript = fs.readFileSync(fixScriptPath, "utf8");
const provisionScript = fs.readFileSync(provisionScriptPath, "utf8");
const watchdogScript = fs.readFileSync(watchdogScriptPath, "utf8");
const watchdogService = fs.readFileSync(watchdogServicePath, "utf8");
const watchdogTimer = fs.readFileSync(watchdogTimerPath, "utf8");
const selfLoopHook = fs.readFileSync(selfLoopHookPath, "utf8");

test("robot-provisioning shell scripts and watchdog units use LF line endings without CRLF", () => {
  assert.equal(fixScript.includes("\r\n"), false, "fix-bcm43569-hotspot.sh must use LF endings");
  assert.equal(provisionScript.includes("\r\n"), false, "provision-robot-dog.sh must use LF endings");
  assert.equal(watchdogScript.includes("\r\n"), false, "doso-hotspot-watchdog.sh must use LF endings");
  assert.equal(watchdogService.includes("\r\n"), false, "doso-hotspot-watchdog.service must use LF endings");
  assert.equal(watchdogTimer.includes("\r\n"), false, "doso-hotspot-watchdog.timer must use LF endings");
  assert.equal(selfLoopHook.includes("\r\n"), false, "99-doso-prevent-self-loop must use LF endings");
});

test("anti-self-loop NetworkManager guard prevents dual-NIC same-SSID outdoor routing loops", () => {
  assert.match(selfLoopHook, /type AP/);
  assert.match(selfLoopHook, /AP_MAC/);
  assert.match(selfLoopHook, /STA_BSSID/);
  assert.match(selfLoopHook, /station dump/);
  assert.match(selfLoopHook, /GENERAL\.CON-UUID/);
  assert.match(selfLoopHook, /NOT a self-loop/);
  assert.match(selfLoopHook, /connection\.autoconnect no/);
  assert.match(selfLoopHook, /nmcli dev disconnect/);
  assert.match(fixScript, /shlex\.quote/);
  assert.match(fixScript, /99-doso-prevent-self-loop/);
  assert.match(fixScript, /guard_same_ssid_sta_profiles/);
  assert.match(provisionScript, /99-doso-prevent-self-loop/);
  assert.match(provisionScript, /connection\.autoconnect no/);
});

test("fix-bcm43569-hotspot.sh builds, strips before signing, and installs paired brcmutil + brcmfmac", () => {
  assert.match(fixScript, /CONFIG_BRCMUTIL=m/);
  assert.match(fixScript, /KBUILD_EXTRA_SYMBOLS="\$src\/brcmutil\/Module\.symvers"/);
  assert.match(fixScript, /CONFIG_BRCMFMAC=m/);
  assert.match(fixScript, /CONFIG_BRCMFMAC_USB=y/);
  assert.match(fixScript, /SDIO_DEVICE_ID_BROADCOM_CYPRESS_89359/);
  assert.match(fixScript, /include\/generated\/utsrelease\.h/);
  assert.match(fixScript, /include\/config\/kernel\.release/);

  const stripIndex = fixScript.indexOf('strip --strip-debug "$util_ko" "$fmac_ko"');
  const signUtilIndex = fixScript.indexOf('"$util_ko"', stripIndex + 1);
  const signFmacIndex = fixScript.indexOf('"$fmac_ko"', stripIndex + 1);
  assert.ok(stripIndex > 0, "must strip debug symbols from compiled modules");
  assert.ok(signUtilIndex > stripIndex, "must sign brcmutil.ko strictly after strip");
  assert.ok(signFmacIndex > stripIndex, "must sign brcmfmac.ko strictly after strip");

  assert.match(fixScript, /scripts\/sign-file" sha512/);
  assert.match(fixScript, /certs\/module_signature\.pem/);
  assert.match(fixScript, /certs\/signing_key\.x509/);
  assert.match(fixScript, /install -m 0644 "\$util_ko" "\$\{updates_dir\}\/brcmutil\.ko"/);
  assert.match(fixScript, /install -m 0644 "\$fmac_ko" "\$\{updates_dir\}\/brcmfmac\.ko"/);
  assert.match(fixScript, /depmod -a "\$krel"/);
});

test("fix-bcm43569-hotspot.sh enforces 5 GHz pure WPA2-CCMP, dnsmasq-base DHCP, and zero hardcoded secrets", () => {
  assert.match(fixScript, /802-11-wireless\.band a/);
  assert.match(fixScript, /802-11-wireless\.powersave 2/);
  assert.match(fixScript, /802-11-wireless-security\.proto rsn/);
  assert.match(fixScript, /802-11-wireless-security\.pairwise ccmp/);
  assert.match(fixScript, /802-11-wireless-security\.group ccmp/);
  assert.match(fixScript, /802-11-wireless-security\.pmf disable/);
  assert.match(fixScript, /ipv4\.method shared/);
  assert.match(fixScript, /ipv4\.never-default yes/);
  assert.match(fixScript, /apt-get install -y --no-install-recommends dnsmasq-base/);
  assert.match(fixScript, /99-doso-wlan1-txpower/);
  assert.doesNotMatch(fixScript, /dosorobotics/i, "must not hardcode any hotspot passphrase");
  assert.doesNotMatch(fixScript, /module\.sig_enforce=0/i, "must never bypass kernel signature enforcement");
});

test("provision-robot-dog.sh delegates BCM43569 fix, ensures dnsmasq-base, and disables PMF", () => {
  assert.match(provisionScript, /--hotspot-conn/);
  assert.match(provisionScript, /DOSO-Hotspot/);
  assert.match(provisionScript, /lsusb -d 0a5c:0bdc/);
  assert.match(provisionScript, /fix-bcm43569-hotspot\.sh/);
  assert.match(provisionScript, /apt-get install -y --no-install-recommends dnsmasq-base/);
  assert.match(provisionScript, /802-11-wireless-security\.proto rsn/);
  assert.match(provisionScript, /802-11-wireless-security\.pairwise ccmp/);
  assert.match(provisionScript, /802-11-wireless-security\.group ccmp/);
  assert.match(provisionScript, /802-11-wireless-security\.pmf disable/);
});

test("fix-bcm43569-hotspot.sh supports C-end DOSO-XXXXXX unambiguous identity, per-device PSK, QR export, and Avahi sync", () => {
  assert.match(fixScript, /--provision-consumer-identity/);
  assert.match(fixScript, /--qr-out/);
  assert.match(fixScript, /--sync-avahi/);
  assert.match(fixScript, /ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"/);
  assert.match(fixScript, /CODE_LEN = 6/);
  assert.match(fixScript, /PSK_LEN = 10/);
  assert.match(fixScript, /\/etc\/doso\/hotspot-identity\.env/);
  assert.match(fixScript, /WIFI:T:WPA;S:/);
  assert.match(fixScript, /<redacted-psk>/);
  assert.match(fixScript, /\/etc\/avahi\/services\/doso-robot\.service/);

  const alphabetMatch = fixScript.match(/ALPHABET = "([^"]+)"/);
  assert.ok(alphabetMatch, "unambiguous alphabet constant must exist");
  const alphabet = alphabetMatch[1];
  for (const ambiguous of ["0", "O", "1", "I", "L"]) {
    assert.equal(alphabet.includes(ambiguous), false, `alphabet must exclude ambiguous char ${ambiguous}`);
  }
});

test("provisioning docs reference fix-bcm43569-hotspot.sh and hotspot beacon watchdog", () => {
  const readme = fs.readFileSync(provisioningReadmePath, "utf8");
  const runbook = fs.readFileSync(runbookPath, "utf8");
  assert.match(readme, /fix-bcm43569-hotspot\.sh/);
  assert.match(readme, /doso-hotspot-watchdog\.timer/);
  assert.match(runbook, /fix-bcm43569-hotspot\.sh/);
  assert.match(runbook, /dnsmasq-base/);
  assert.match(runbook, /clm_blob/);
  assert.match(runbook, /DOSO-XXXXXX/);
  assert.match(runbook, /--provision-consumer-identity/);
  assert.match(runbook, /doso-hotspot-watchdog\.timer/);
});

test("hotspot beacon watchdog units, guards, and provisioning integration are wired cleanly", () => {
  assert.match(watchdogService, /Type=oneshot/);
  assert.match(watchdogService, /ExecStart=\/usr\/local\/sbin\/doso-hotspot-watchdog\.sh/);
  assert.match(watchdogTimer, /OnUnitActiveSec=180s/);
  assert.match(watchdogTimer, /Unit=doso-hotspot-watchdog\.service/);
  assert.match(watchdogTimer, /WantedBy=timers\.target/);

  assert.match(watchdogScript, /ACTIVE_STA_MAX_MS/);
  assert.match(watchdogScript, /STALE_STA_FALLBACK_MS/);
  assert.match(watchdogScript, /probe_beacon_once/);
  assert.match(watchdogScript, /recover_via_nm/);
  assert.match(watchdogScript, /recover_via_driver_reload/);
  assert.match(watchdogScript, /if \[\[ "\$probe_drv" == "brcmfmac" \]\]/);
  assert.doesNotMatch(watchdogScript, /dosorobotics/i, "watchdog must not hardcode passphrases");

  assert.match(fixScript, /doso-usb-stability\.service/);
  assert.match(fixScript, /install_hotspot_watchdog/);
  assert.match(fixScript, /doso-hotspot-watchdog\.timer/);
  assert.match(fixScript, /\/etc\/doso\/hotspot-watchdog\.env/);
  assert.match(fixScript, /--skip-watchdog/);
  assert.match(provisionScript, /doso-hotspot-watchdog\.sh/);
  assert.match(provisionScript, /doso-hotspot-watchdog\.timer/);
  assert.match(provisionScript, /\/etc\/doso\/hotspot-watchdog\.env/);
});

test("bash syntax check and CLI flag validation (POSIX environments)", { skip: process.platform === "win32" }, () => {
  for (const script of [fixScriptPath, provisionScriptPath, watchdogScriptPath]) {
    const syntax = spawnSync("bash", ["-n", script], { encoding: "utf8" });
    assert.equal(syntax.status, 0, `bash -n failed for ${path.basename(script)}: ${syntax.stderr}`);
  }

  const help = spawnSync("bash", [fixScriptPath, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0, `--help failed: ${help.stderr}`);
  assert.match(help.stdout, /--check-only/);
  assert.match(help.stdout, /--source-tarball/);
  assert.match(help.stdout, /--provision-consumer-identity/);
  assert.match(help.stdout, /--skip-watchdog/);
  assert.match(help.stdout, /--probe-iface/);

  const wdHelp = spawnSync("bash", [watchdogScriptPath, "--help"], { encoding: "utf8" });
  assert.equal(wdHelp.status, 0, `watchdog --help failed: ${wdHelp.stderr}`);
  assert.match(wdHelp.stdout, /--check-only/);
  assert.match(wdHelp.stdout, /--dry-run/);

  const dryIdentity = spawnSync("bash", [
    fixScriptPath,
    "--dry-run",
    "--skip-driver",
    "--skip-apt",
    "--provision-consumer-identity",
    "--rotate-psk",
    "--identity-file",
    "/tmp/nonexistent-doso-id-test.env",
    "--qr-out",
    "/tmp/nonexistent-doso-qr-test.txt",
  ], { encoding: "utf8" });
  assert.equal(dryIdentity.status, 0, `consumer identity dry-run failed: ${dryIdentity.stderr}`);
  assert.match(dryIdentity.stdout, /SSID=DOSO-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}/);
  assert.match(dryIdentity.stdout, /<redacted-psk>/);
  assert.match(dryIdentity.stdout, /doso-hotspot-watchdog\.timer/);

  const badChannel = spawnSync("bash", [fixScriptPath, "--dry-run", "--channel", "6"], { encoding: "utf8" });
  assert.notEqual(badChannel.status, 0, "2.4 GHz channel 6 must be rejected");
  assert.match(badChannel.stderr, /non-DFS 5 GHz channel/);
});

function runWatchdogScenario({
  scanResults,
  stationDump = "",
  probeLink = "3: wlan0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 state UP",
  probeDriver = "rtw_8822ce",
  hotspotDriver = "brcmfmac",
  extraArgs = [],
}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "doso-wd-test-"));
  const binDir = path.join(tmpDir, "bin");
  const stateDir = path.join(tmpDir, "state");
  const logFile = path.join(tmpDir, "actions.log");
  const scanCounterFile = path.join(tmpDir, "scan_idx");
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(scanCounterFile, "0", "utf8");

  const writeShim = (name, body) => {
    const p = path.join(binDir, name);
    fs.writeFileSync(p, `#!/usr/bin/env bash\nset -eu\n${body}\n`, { mode: 0o755 });
  };

  writeShim("sleep", "exit 0");
  writeShim("nmcli", `
if [[ "$*" == *"connection show"* && "$*" == *"-f NAME"* ]]; then
  echo "DOSO-Hotspot"
  exit 0
fi
if [[ "$*" == *"connection.autoconnect"* ]]; then
  echo "yes"
  exit 0
fi
echo "nmcli $*" >> "${logFile}"
`);
  writeShim("ip", `
if [[ "$1" == "-4" ]]; then
  echo "9: wlan1 inet 192.168.50.1/24 brd 192.168.50.255 scope global wlan1"
  exit 0
fi
if [[ "$1" == "link" && "$4" == "wlan0" ]]; then
  echo "${probeLink}"
  exit 0
fi
exit 0
`);
  writeShim("ss", `echo "UNCONN 0 0 0.0.0.0:67 0.0.0.0:*"`);
  writeShim("ethtool", `
if [[ "$2" == "wlan0" ]]; then
  echo "driver: ${probeDriver}"
else
  echo "driver: ${hotspotDriver}"
fi
`);
  writeShim("modprobe", `echo "modprobe $*" >> "${logFile}"`);

  const scanCases = scanResults
    .map((entry, idx) => `  ${idx}) ${entry} ;;`)
    .join("\n");
  writeShim("iw", `
if [[ "$1" == "dev" && "$2" == "wlan1" && "$3" == "info" ]]; then
  cat << 'IWINFO'
Interface wlan1
\taddr 78:bd:bc:00:55:e1
\tssid DOSO-Z4CBPA
\ttype AP
\tchannel 149 (5745 MHz), width: 20 MHz, center1: 5745 MHz
\ttxpower 18.00 dBm
IWINFO
  exit 0
fi
if [[ "$1" == "dev" && "$2" == "wlan1" && "$3" == "get" && "$4" == "power_save" ]]; then
  echo "Power save: off"
  exit 0
fi
if [[ "$1" == "dev" && "$2" == "wlan1" && "$3" == "station" && "$4" == "dump" ]]; then
  cat << 'STADUMP'
${stationDump}
STADUMP
  exit 0
fi
if [[ "$1" == "dev" && "$2" == "wlan0" && "$3" == "scan" ]]; then
  idx="$(cat "${scanCounterFile}")"
  echo $((idx + 1)) > "${scanCounterFile}"
  case "$idx" in
${scanCases}
    *) echo "BSS ca:91:e9:3e:9f:a7(on wlan0)" ;;
  esac
  exit 0
fi
echo "iw $*" >> "${logFile}"
`);

  try {
    const res = spawnSync("bash", [watchdogScriptPath, ...extraArgs], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH || "/usr/bin:/bin"}`,
        WATCHDOG_ENV_FILE: path.join(tmpDir, "missing.env"),
        STATE_DIR: stateDir,
        BEACON_CONFIRM_DELAY_SEC: "0",
        RECOVER_COOLDOWN_SEC: "90",
        RELOAD_COOLDOWN_SEC: "900",
      },
    });
    const actions = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "";
    return { status: res.status, stdout: res.stdout, stderr: res.stderr, actions };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test("watchdog behavioral flows (POSIX environments)", { skip: process.platform === "win32" }, () => {
  const beaconHit = `printf 'BSS 78:bd:bc:00:55:e1(on wlan0)\\n\\tfreq: 5745\\n\\tSSID: DOSO-Z4CBPA\\n'`;
  const beaconMiss = `printf 'BSS ca:91:e9:3e:9f:a7(on wlan0)\\n\\tfreq: 5745\\n\\tSSID: Neighbor\\n'`;

  // 1. Healthy AP: beacon seen on first scan -> no recovery actions.
  const healthy = runWatchdogScenario({ scanResults: [beaconHit] });
  assert.equal(healthy.status, 0, healthy.stderr);
  assert.equal(healthy.actions.trim(), "");

  // 2. Silent beacon stall with stale ghost station -> recovers via NM down/up without reloading module.
  const staleDump = `Station ae:9d:d8:91:89:82 (on wlan1)\n\tinactive time:\t606000 ms`;
  const stall = runWatchdogScenario({
    scanResults: [beaconMiss, beaconMiss, beaconHit],
    stationDump: staleDump,
  });
  assert.equal(stall.status, 0, stall.stderr);
  assert.match(stall.actions, /nmcli connection down id DOSO-Hotspot/);
  assert.match(stall.actions, /nmcli connection up id DOSO-Hotspot/);
  assert.match(stall.actions, /iw dev wlan1 set txpower fixed 1800/);
  assert.doesNotMatch(stall.actions, /modprobe/);

  // 3. Active client guard: misses beacon but active client (<30s) -> defer recovery.
  const activeDump = `Station ae:9d:d8:91:89:82 (on wlan1)\n\tinactive time:\t4000 ms`;
  const guarded = runWatchdogScenario({
    scanResults: [beaconMiss, beaconMiss],
    stationDump: activeDump,
  });
  assert.equal(guarded.status, 0, guarded.stderr);
  assert.equal(guarded.actions.trim(), "");
  assert.match(guarded.stdout, /active station present/);

  // 4. Escalation: post-NM scan still misses beacon -> reloads brcmfmac (probe uses rtw_8822ce).
  const escalated = runWatchdogScenario({
    scanResults: [beaconMiss, beaconMiss, beaconMiss],
    stationDump: staleDump,
    probeDriver: "rtw_8822ce",
  });
  assert.equal(escalated.status, 0, escalated.stderr);
  assert.match(escalated.actions, /modprobe -r brcmfmac brcmutil/);
  assert.match(escalated.actions, /modprobe brcmfmac/);

  // 5. Safety guard: refuses brcmfmac reload when probe interface also uses brcmfmac.
  const refused = runWatchdogScenario({
    scanResults: [beaconMiss, beaconMiss, beaconMiss],
    stationDump: staleDump,
    probeDriver: "brcmfmac",
  });
  assert.equal(refused.status, 0, refused.stderr);
  assert.doesNotMatch(refused.actions, /modprobe/);
  assert.match(refused.stdout, /Refusing brcmfmac reload/);

  // 6. Fallback zombie-station recovery when probe wlan0 is DOWN.
  const fallback = runWatchdogScenario({
    scanResults: [],
    probeLink: "3: wlan0: <BROADCAST,MULTICAST> mtu 1500 state DOWN",
    stationDump: `Station ae:9d:d8:91:89:82 (on wlan1)\n\tinactive time:\t700000 ms`,
  });
  assert.equal(fallback.status, 0, fallback.stderr);
  assert.match(fallback.actions, /nmcli connection down id DOSO-Hotspot/);
  assert.match(fallback.actions, /nmcli connection up id DOSO-Hotspot/);

  // 7. --check-only reports failure without mutating state.
  const checkFail = runWatchdogScenario({
    scanResults: [beaconMiss, beaconMiss],
    stationDump: staleDump,
    extraArgs: ["--check-only"],
  });
  assert.equal(checkFail.status, 1);
  assert.equal(checkFail.actions.trim(), "");
  assert.match(checkFail.stdout, /Silent beacon stall/);
});

test("fix-bcm43569-hotspot.sh safely POSIX-quotes hotspot passwords with quotes and $ characters", () => {
  const pyCheck = spawnSync("python3", ["--version"], { encoding: "utf8" });
  const pyBin = pyCheck.status === 0 ? "python3" : "python";
  const tmpEnv = path.join(os.tmpdir(), `doso-hs-id-${process.pid}.env`);
  try {
    fs.writeFileSync(tmpEnv, "DOSO_HOTSPOT_SSID='DOSO-TEST'\nDOSO_HOTSPOT_PSK='Ab'\"'\"'$c\"d 99'\n", "utf8");
    const m = fixScript.match(/def parse_env_value\(raw\):[\s\S]*?return shlex\.quote\(val\)/);
    assert.ok(m, "fix-bcm43569-hotspot.sh must define parse_env_value and format_env_value");
    const script = [
      "import pathlib, re, shlex",
      m[0],
      `lines = pathlib.Path(${JSON.stringify(tmpEnv)}).read_text(encoding='utf-8').splitlines()`,
      "vals = dict(line.split('=', 1) for line in lines if '=' in line)",
      "psk = parse_env_value(vals['DOSO_HOTSPOT_PSK'])",
      "assert psk == \"Ab'$c\\\"d 99\", repr(psk)",
      "encoded = format_env_value(psk)",
      "assert parse_env_value(encoded) == psk",
      "edge = \"'quoted' and $(id)'\"",
      "assert parse_env_value(format_env_value(edge)) == edge",
      "print('ENV_QUOTE_OK')",
    ].join("\n");
    const res = spawnSync(pyBin, ["-c", script], { encoding: "utf8" });
    assert.equal(res.status, 0, `python env roundtrip failed: ${res.stderr}`);
    assert.match(res.stdout, /ENV_QUOTE_OK/);
  } finally {
    fs.rmSync(tmpEnv, { force: true });
  }
});

test("fix-bcm43569-hotspot.sh and provision-robot-dog.sh support auto channel conflict avoidance (channel 165) and disable WPS", () => {
  assert.match(fixScript, /HOTSPOT_CHANNEL="auto"/);
  assert.match(fixScript, /resolve_hotspot_channel/);
  assert.match(fixScript, /HOTSPOT_CHANNEL="44"/);
  assert.match(fixScript, /802-11-wireless-security\.wps-method 1/);
  assert.match(fixScript, /Co-channel overlap detected/);

  assert.match(provisionScript, /HOTSPOT_CHANNEL="auto"/);
  assert.match(provisionScript, /--channel\)/);
  assert.match(provisionScript, /resolve_hotspot_channel/);
  assert.match(provisionScript, /HOTSPOT_CHANNEL="165"/);
  assert.match(provisionScript, /802-11-wireless-security\.wps-method 1/);
  assert.equal(provisionScript.includes("\r\n"), false, "provision-robot-dog.sh must remain LF-only");
});
