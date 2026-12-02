#!/usr/bin/env bash
# DOSO BCM43569 (0a5c:0bdc) 5 GHz Hotspot Beacon Watchdog
#
# Prevents silent AP beacon freezes observed on RDK S100P (6.1.158-rt58,
# BCM43569A2 firmware 7.35.143.46 / brcmfmac): after high-throughput sessions
# or abrupt client drops, wlan1 can remain UP/AP in NetworkManager and
# wpa_supplicant while emitting zero 5 GHz beacons and trapping stale station
# entries (iw station del succeeds without clearing them).
#
# Detection & recovery order:
#   1. Structural check: AP mode, IPv4 address, DHCP UDP :67 listener, txpower,
#      and power_save=off.
#   2. Read-only single-frequency RF beacon self-check via wlan0 (~100 ms, never
#      disrupts wlan0), requiring 2 consecutive clean misses before recovery.
#   3. Active-client guard: never bounces hotspot if any station had traffic
#      within ACTIVE_STA_MAX_MS.
#   4. Fallback zombie-station detector when probe interface cannot scan.
#   5. Tiered recovery: nmcli down/up + 18 dBm txpower lock; only escalates to
#      brcmfmac module reload (never touching wlan0's driver) if post-restart
#      RF check still misses beacons and reload cooldown elapsed.

set -euo pipefail

ENV_FILE="${WATCHDOG_ENV_FILE:-/etc/doso/hotspot-watchdog.env}"
if [[ -f "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$ENV_FILE"
fi

HOTSPOT_CONN="${HOTSPOT_CONN:-}"
HOTSPOT_IFACE="${HOTSPOT_IFACE:-wlan1}"
PROBE_IFACE="${PROBE_IFACE:-wlan0}"
TXPOWER_DBM="${TXPOWER_DBM:-18}"
ACTIVE_STA_MAX_MS="${ACTIVE_STA_MAX_MS:-30000}"
STALE_STA_FALLBACK_MS="${STALE_STA_FALLBACK_MS:-600000}"
BEACON_CONFIRM_DELAY_SEC="${BEACON_CONFIRM_DELAY_SEC:-4}"
RECOVER_COOLDOWN_SEC="${RECOVER_COOLDOWN_SEC:-90}"
RELOAD_COOLDOWN_SEC="${RELOAD_COOLDOWN_SEC:-900}"
SCAN_TIMEOUT_SEC="${SCAN_TIMEOUT_SEC:-8}"
STATE_DIR="${STATE_DIR:-/run/doso-hotspot-watchdog}"
LOCK_FILE="${LOCK_FILE:-${STATE_DIR}/lock}"
DRY_RUN="${DRY_RUN:-0}"
CHECK_ONLY="${CHECK_ONLY:-0}"
VERBOSE="${VERBOSE:-0}"

usage() {
  cat << 'EOF'
Usage: doso-hotspot-watchdog.sh [options]

Options:
  --check-only     Run read-only beacon/AP health check and exit non-zero if unhealthy
  --dry-run        Print planned recovery actions without modifying network/driver state
  --verbose        Log healthy checks as well as warnings/recoveries
  --conn NAME      NetworkManager hotspot profile name (default: auto-detect)
  --iface IFACE    Hotspot Wi-Fi interface (default: wlan1)
  --probe IFACE    Secondary Wi-Fi interface for single-freq RF beacon check (default: wlan0)
  -h, --help       Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check-only) CHECK_ONLY=1; VERBOSE=1; shift ;;
    --dry-run) DRY_RUN=1; VERBOSE=1; shift ;;
    --verbose) VERBOSE=1; shift ;;
    --conn) HOTSPOT_CONN="${2:?--conn requires a value}"; shift 2 ;;
    --iface) HOTSPOT_IFACE="${2:?--iface requires a value}"; shift 2 ;;
    --probe) PROBE_IFACE="${2:?--probe requires a value}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) printf '[doso-hotspot-watchdog] ERROR: Unknown option: %s\n' "$1" >&2; exit 2 ;;
  esac
done

log() {
  printf '[doso-hotspot-watchdog] %s\n' "$*"
}

debug_log() {
  if [[ "$VERBOSE" -eq 1 ]]; then
    log "$*"
  fi
}

run_cmd() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[doso-hotspot-watchdog] [dry-run]'
    printf ' %q' "$@"
    printf '\n'
    return 0
  fi
  "$@"
}

now_epoch() {
  date +%s
}

cooldown_active() {
  local stamp_file="$1"
  local cooldown_sec="$2"
  [[ -f "$stamp_file" ]] || return 1
  local last now elapsed
  last="$(cat "$stamp_file" 2>/dev/null || echo 0)"
  [[ "$last" =~ ^[0-9]+$ ]] || return 1
  now="$(now_epoch)"
  elapsed=$(( now - last ))
  (( elapsed < cooldown_sec ))
}

mark_timestamp() {
  local stamp_file="$1"
  if [[ "$DRY_RUN" -eq 0 ]]; then
    mkdir -p "$STATE_DIR"
    now_epoch > "$stamp_file"
  fi
}

detect_hotspot_conn() {
  if [[ -n "$HOTSPOT_CONN" ]]; then
    printf '%s\n' "$HOTSPOT_CONN"
    return 0
  fi
  local existing
  existing="$(timeout 5 nmcli -t -f NAME connection show 2>/dev/null || true)"
  if grep -Fxq "DOSO-Hotspot" <<< "$existing"; then
    printf 'DOSO-Hotspot\n'
    return 0
  fi
  if grep -Fxq "dog-hotspot" <<< "$existing"; then
    printf 'dog-hotspot\n'
    return 0
  fi
  return 1
}

iface_driver() {
  local iface="$1"
  if command -v ethtool >/dev/null 2>&1; then
    ethtool -i "$iface" 2>/dev/null | awk '/^driver:/ {print $2; exit}' || true
    return 0
  fi
  local drv_link="/sys/class/net/${iface}/device/driver"
  if [[ -L "$drv_link" ]]; then
    basename "$(readlink -f "$drv_link")"
  fi
}

is_rfkill_blocked() {
  local iface="$1"
  local phy_dir="/sys/class/net/${iface}/phy80211"
  [[ -d "$phy_dir" ]] || return 1
  local rf_dir soft hard
  for rf_dir in "${phy_dir}"/rfkill*; do
    [[ -d "$rf_dir" ]] || continue
    soft="$(cat "${rf_dir}/soft" 2>/dev/null || echo 0)"
    hard="$(cat "${rf_dir}/hard" 2>/dev/null || echo 0)"
    if [[ "$soft" == "1" || "$hard" == "1" ]]; then
      return 0
    fi
  done
  return 1
}

parse_iw_info() {
  local info="$1"
  AP_TYPE="$(awk '/^[[:space:]]*type / {print $2; exit}' <<< "$info")"
  AP_BSSID="$(awk '/^[[:space:]]*addr / {print tolower($2); exit}' <<< "$info")"
  AP_FREQ="$(awk '/^[[:space:]]*channel / {gsub(/[()]/, "", $3); print $3; exit}' <<< "$info")"
  AP_SSID="$(awk '/^[[:space:]]*ssid / {$1=""; sub(/^ /, ""); print; exit}' <<< "$info")"
  AP_TXPOWER_INT="$(awk '/^[[:space:]]*txpower / {split($2, a, "."); print a[1]; exit}' <<< "$info")"
}

# Sets STA_TOTAL and STA_MIN_INACTIVE_MS (empty when STA_TOTAL==0).
inspect_stations() {
  local dump
  dump="$(timeout 5 iw dev "$HOTSPOT_IFACE" station dump 2>/dev/null || true)"
  STA_TOTAL=0
  STA_MIN_INACTIVE_MS=""
  local line ms
  while IFS= read -r line; do
    if [[ "$line" == Station\ * ]]; then
      STA_TOTAL=$((STA_TOTAL + 1))
    elif [[ "$line" =~ inactive[[:space:]]+time:[[:space:]]+([0-9]+)[[:space:]]+ms ]]; then
      ms="${BASH_REMATCH[1]}"
      if [[ -z "$STA_MIN_INACTIVE_MS" ]] || (( ms < STA_MIN_INACTIVE_MS )); then
        STA_MIN_INACTIVE_MS="$ms"
      fi
    fi
  done <<< "$dump"
}

has_active_station() {
  local threshold_ms="$1"
  inspect_stations
  if (( STA_TOTAL > 0 )) && [[ -n "$STA_MIN_INACTIVE_MS" ]] && (( STA_MIN_INACTIVE_MS < threshold_ms )); then
    return 0
  fi
  return 1
}

probe_iface_ready() {
  [[ -n "$PROBE_IFACE" && "$PROBE_IFACE" != "$HOTSPOT_IFACE" ]] || return 1
  local link_line
  link_line="$(ip link show dev "$PROBE_IFACE" 2>/dev/null | head -n 1 || true)"
  [[ -n "$link_line" ]] || return 1
  grep -Eq '<[^>]*\bUP\b[^>]*>' <<< "$link_line"
}

# Returns:
#   0 = BSSID seen on target frequency
#   1 = scan succeeded cleanly, BSSID NOT seen
#   2 = scan inconclusive (probe iface unavailable / busy / timed out)
probe_beacon_once() {
  local freq="$1"
  local bssid="$2"
  [[ -n "$freq" && -n "$bssid" ]] || return 2
  probe_iface_ready || return 2

  local attempt out rc
  for attempt in 1 2; do
    set +e
    out="$(timeout "$SCAN_TIMEOUT_SEC" iw dev "$PROBE_IFACE" scan freq "$freq" 2>&1)"
    rc=$?
    set -e
    if (( rc == 0 )); then
      if grep -iqE "^BSS ${bssid}\b" <<< "$out"; then
        return 0
      fi
      return 1
    fi
    if grep -qiE 'busy|-16' <<< "$out" && (( attempt == 1 )); then
      sleep 2
      continue
    fi
    return 2
  done
  return 2
}

enforce_txpower_and_powersave() {
  local txpower_mbm=$(( TXPOWER_DBM * 100 ))
  run_cmd timeout 5 iw dev "$HOTSPOT_IFACE" set power_save off >/dev/null 2>&1 || true
  run_cmd timeout 5 iw dev "$HOTSPOT_IFACE" set txpower fixed "$txpower_mbm" >/dev/null 2>&1 || true
}

recover_via_nm() {
  local conn="$1"
  local reason="$2"
  local stamp="${STATE_DIR}/last_nm_recover"

  if cooldown_active "$stamp" "$RECOVER_COOLDOWN_SEC"; then
    log "Recovery skipped (${reason}): NM cooldown (${RECOVER_COOLDOWN_SEC}s) active."
    return 1
  fi

  log "Recovering hotspot '${conn}' on ${HOTSPOT_IFACE} via NetworkManager (${reason}) ..."
  mark_timestamp "$stamp"
  run_cmd timeout 15 nmcli connection down id "$conn" >/dev/null 2>&1 || true
  if [[ "$DRY_RUN" -eq 0 ]]; then sleep 2; fi
  run_cmd timeout 25 nmcli connection up id "$conn" >/dev/null 2>&1 || {
    log "WARN: nmcli connection up id '${conn}' failed."
    return 1
  }
  if [[ "$DRY_RUN" -eq 0 ]]; then sleep 3; fi
  enforce_txpower_and_powersave
  return 0
}

recover_via_driver_reload() {
  local conn="$1"
  local reason="$2"
  local stamp="${STATE_DIR}/last_driver_reload"

  if cooldown_active "$stamp" "$RELOAD_COOLDOWN_SEC"; then
    log "Driver reload skipped (${reason}): cooldown (${RELOAD_COOLDOWN_SEC}s) active."
    return 1
  fi

  local probe_drv hot_drv
  probe_drv="$(iface_driver "$PROBE_IFACE")"
  hot_drv="$(iface_driver "$HOTSPOT_IFACE")"
  if [[ "$probe_drv" == "brcmfmac" ]]; then
    log "WARN: Refusing brcmfmac reload because probe interface ${PROBE_IFACE} also uses brcmfmac."
    return 1
  fi
  if [[ -n "$hot_drv" && "$hot_drv" != "brcmfmac" ]]; then
    log "WARN: Refusing brcmfmac reload because ${HOTSPOT_IFACE} uses driver '${hot_drv}'."
    return 1
  fi

  log "Escalating recovery (${reason}): reloading brcmutil + brcmfmac (${PROBE_IFACE} stays untouched) ..."
  mark_timestamp "$stamp"
  run_cmd timeout 15 modprobe -r brcmfmac brcmutil >/dev/null 2>&1 || true
  if [[ "$DRY_RUN" -eq 0 ]]; then sleep 1; fi
  run_cmd timeout 15 modprobe brcmfmac >/dev/null 2>&1 || {
    log "ERROR: modprobe brcmfmac failed."
    return 1
  }
  if [[ "$DRY_RUN" -eq 0 ]]; then sleep 4; fi
  run_cmd timeout 25 nmcli connection up id "$conn" >/dev/null 2>&1 || true
  if [[ "$DRY_RUN" -eq 0 ]]; then sleep 2; fi
  enforce_txpower_and_powersave
  return 0
}

main() {
  mkdir -p "$STATE_DIR" 2>/dev/null || true
  if command -v flock >/dev/null 2>&1 && [[ "$CHECK_ONLY" -eq 0 ]]; then
    exec 9>"$LOCK_FILE"
    if ! flock -n 9; then
      debug_log "Another watchdog instance is running; exiting."
      exit 0
    fi
  fi

  local conn
  if ! conn="$(detect_hotspot_conn)"; then
    debug_log "No DOSO hotspot profile configured; skipping."
    exit 0
  fi

  local autoconnect
  autoconnect="$(timeout 5 nmcli -g connection.autoconnect connection show id "$conn" 2>/dev/null | head -n 1 || true)"
  if [[ "$autoconnect" == "no" ]]; then
    debug_log "Hotspot profile '${conn}' has autoconnect=no; skipping."
    exit 0
  fi

  local iw_info=""
  iw_info="$(timeout 5 iw dev "$HOTSPOT_IFACE" info 2>/dev/null || true)"
  if [[ -z "$iw_info" ]]; then
    if command -v lsusb >/dev/null 2>&1 && lsusb -d 0a5c:0bdc >/dev/null 2>&1; then
      if [[ "$CHECK_ONLY" -eq 1 ]]; then
        log "FAIL: USB adapter 0a5c:0bdc present but interface ${HOTSPOT_IFACE} is missing."
        exit 1
      fi
      recover_via_driver_reload "$conn" "interface ${HOTSPOT_IFACE} missing while 0a5c:0bdc present" || true
      exit 0
    fi
    debug_log "Neither ${HOTSPOT_IFACE} nor USB adapter 0a5c:0bdc is present; skipping."
    exit 0
  fi

  if is_rfkill_blocked "$HOTSPOT_IFACE"; then
    debug_log "${HOTSPOT_IFACE} is rfkill-blocked; skipping."
    exit 0
  fi

  parse_iw_info "$iw_info"

  # 1. Structural AP / IPv4 / DHCP checks
  local ipv4 dhcp_ok=0 structural_issue=""
  ipv4="$(ip -4 -o addr show dev "$HOTSPOT_IFACE" 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n 1 || true)"
  if command -v ss >/dev/null 2>&1 && ss -ulnp 2>/dev/null | grep -Eq ':67\b'; then
    dhcp_ok=1
  fi

  if [[ "$AP_TYPE" != "AP" || -z "$AP_FREQ" || -z "$AP_BSSID" ]]; then
    structural_issue="interface not in AP mode (type=${AP_TYPE:-none}, freq=${AP_FREQ:-none})"
  elif [[ -z "$ipv4" ]]; then
    structural_issue="missing IPv4 address on ${HOTSPOT_IFACE}"
  elif (( dhcp_ok == 0 )); then
    structural_issue="DHCP UDP :67 listener missing"
  fi

  if [[ -n "$structural_issue" ]]; then
    if [[ "$CHECK_ONLY" -eq 1 ]]; then
      log "FAIL: ${structural_issue}"
      exit 1
    fi
    if has_active_station "$ACTIVE_STA_MAX_MS"; then
      log "WARN: ${structural_issue}, but active station present (min_inactive=${STA_MIN_INACTIVE_MS}ms); skipping bounce."
      exit 0
    fi
    recover_via_nm "$conn" "$structural_issue" || true
    exit 0
  fi

  # Non-disruptive guard: keep txpower capped and power_save disabled.
  if [[ "$CHECK_ONLY" -eq 0 ]]; then
    if [[ "$AP_TXPOWER_INT" =~ ^[0-9]+$ ]] && (( AP_TXPOWER_INT > TXPOWER_DBM + 1 )); then
      log "Re-applying ${HOTSPOT_IFACE} TX power cap (${AP_TXPOWER_INT} dBm -> ${TXPOWER_DBM} dBm)."
      enforce_txpower_and_powersave
    else
      local ps_state
      ps_state="$(timeout 5 iw dev "$HOTSPOT_IFACE" get power_save 2>/dev/null || true)"
      if ! grep -qi "off" <<< "$ps_state"; then
        log "Re-disabling power_save on ${HOTSPOT_IFACE}."
        run_cmd timeout 5 iw dev "$HOTSPOT_IFACE" set power_save off >/dev/null 2>&1 || true
      fi
    fi
  fi

  # 2. Primary check: live single-frequency RF beacon self-test via PROBE_IFACE
  local probe_rc=2
  set +e
  probe_beacon_once "$AP_FREQ" "$AP_BSSID"
  probe_rc=$?
  set -e

  if (( probe_rc == 0 )); then
    debug_log "PASS: Live RF beacon verified on ${PROBE_IFACE} (bssid=${AP_BSSID}, ssid=${AP_SSID}, freq=${AP_FREQ} MHz)."
    exit 0
  fi

  if (( probe_rc == 1 )); then
    if [[ "$DRY_RUN" -eq 0 ]]; then
      sleep "$BEACON_CONFIRM_DELAY_SEC"
    fi
    local confirm_rc=2
    set +e
    probe_beacon_once "$AP_FREQ" "$AP_BSSID"
    confirm_rc=$?
    set -e

    if (( confirm_rc == 0 )); then
      debug_log "PASS: Live RF beacon confirmed on retry (bssid=${AP_BSSID}, freq=${AP_FREQ} MHz)."
      exit 0
    fi

    if (( confirm_rc == 1 )); then
      if [[ "$CHECK_ONLY" -eq 1 ]]; then
        log "FAIL: Silent beacon stall — ${PROBE_IFACE} scanned ${AP_FREQ} MHz twice without seeing ${AP_BSSID} (${AP_SSID})."
        exit 1
      fi

      if has_active_station "$ACTIVE_STA_MAX_MS"; then
        log "WARN: ${PROBE_IFACE} missed beacon for ${AP_BSSID} on ${AP_FREQ} MHz, but active station present (min_inactive=${STA_MIN_INACTIVE_MS}ms); deferring recovery."
        exit 0
      fi

      if recover_via_nm "$conn" "silent beacon stall (2 consecutive misses on ${PROBE_IFACE} freq ${AP_FREQ} MHz, stations=${STA_TOTAL}, min_inactive=${STA_MIN_INACTIVE_MS:-none}ms)"; then
        if [[ "$DRY_RUN" -eq 1 ]]; then
          exit 0
        fi
        local post_info post_rc=2
        post_info="$(timeout 5 iw dev "$HOTSPOT_IFACE" info 2>/dev/null || true)"
        if [[ -n "$post_info" ]]; then
          parse_iw_info "$post_info"
          set +e
          probe_beacon_once "$AP_FREQ" "$AP_BSSID"
          post_rc=$?
          set -e
        fi
        if (( post_rc == 0 )); then
          log "SUCCESS: Hotspot '${conn}' (${AP_SSID}) RF beacon restored on ${AP_FREQ} MHz."
          exit 0
        fi
        if (( post_rc == 1 )); then
          log "WARN: RF beacon still absent after NetworkManager restart; escalating to brcmfmac reload."
          recover_via_driver_reload "$conn" "beacon still absent after NM restart" || true
        fi
      fi
      exit 0
    fi
  fi

  # 3. Fallback check when PROBE_IFACE cannot scan: detect trapped zombie stations
  inspect_stations
  if (( STA_TOTAL > 0 )) && [[ -n "$STA_MIN_INACTIVE_MS" ]] && (( STA_MIN_INACTIVE_MS >= STALE_STA_FALLBACK_MS )); then
    if [[ "$CHECK_ONLY" -eq 1 ]]; then
      log "FAIL: Probe ${PROBE_IFACE} unavailable and all ${STA_TOTAL} station(s) are stale (min_inactive=${STA_MIN_INACTIVE_MS}ms >= ${STALE_STA_FALLBACK_MS}ms)."
      exit 1
    fi
    recover_via_nm "$conn" "fallback zombie-station recovery (probe unavailable, stations=${STA_TOTAL}, min_inactive=${STA_MIN_INACTIVE_MS}ms)" || true
    exit 0
  fi

  debug_log "PASS: Structural hotspot checks ok (probe=${PROBE_IFACE} inconclusive, stations=${STA_TOTAL})."
  exit 0
}

main "$@"
