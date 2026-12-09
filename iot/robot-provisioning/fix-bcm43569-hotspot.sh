#!/usr/bin/env bash
# DOSO RDK S100P BCM43569 (0a5c:0bdc) USB Hotspot Driver + 5 GHz AP + DHCP Fix
#
# Resolves three root causes observed on D-Robotics RDK S100P (6.1.158-rt58-DR-4.0.5):
#   1. Stock vendor brcmfmac.ko aborts with -ENOENT (-2) when optional
#      brcm/brcmfmac43569.clm_blob is absent, while any non-empty clm_blob fails
#      firmware clmload IOVAR with -52 (BCME_UNSUPPORTED) -> -5 (EIO).
#      Fix: build paired upstream Linux v<X.Y.Z> brcmutil.ko + brcmfmac.ko against
#      installed RDK linux-headers, preserve exact UTS_RELEASE, strip debug info,
#      sign with RDK's included kernel build key (respecting CONFIG_MODULE_SIG_FORCE),
#      and install under /lib/modules/$(uname -r)/updates/.
#   2. BCM43569A2 firmware 7.35.143.46 (0a5c:0bdc) does not emit AP beacons on
#      2.4 GHz (band=bg) and fails Android 12/13 4-way handshake with PMF enabled.
#      Fix: configure 5 GHz non-DFS channel (default ch 149 / 5745 MHz), pure
#      WPA2-CCMP (proto=rsn, pairwise=ccmp, group=ccmp, pmf=disable), powersave=off,
#      and 18 dBm TX power cap via NetworkManager dispatcher.
#   3. Minimal RDK images lack dnsmasq, so NetworkManager ipv4.method=shared leaves
#      UDP port 67 unbound (clients hang obtaining an IP).
#      Fix: install dnsmasq-base (--no-install-recommends) without installing the
#      conflicting global dnsmasq systemd service (keeping systemd-resolved intact).
#   4. BCM43569A2 firmware 7.35.143.46 can silently stop transmitting 5 GHz AP
#      beacons after high-throughput traffic or abrupt client drops while NM and
#      wpa_supplicant still report UP/COMPLETED and ghost stations ignore del.
#      Fix: install doso-usb-stability.service (autosuspend=-1, usbfs=256MB) and
#      doso-hotspot-watchdog.timer (30s read-only wlan0 single-freq RF beacon
#      self-check with active-client guard, NM reactivate, and brcmfmac reload
#      escalation).
#
# Safety:
#   - Never touches wlan0 or disconnects external Wi-Fi.
#   - Never bypasses or disables CONFIG_MODULE_SIG_FORCE.
#   - Never enables robot motors or sends motion RPCs.

set -euo pipefail

HOTSPOT_CONN=""
HOTSPOT_IFACE="wlan1"
PROBE_IFACE="wlan0"
HOTSPOT_SSID=""
HOTSPOT_PSK=""
HOTSPOT_CHANNEL="auto"
HOTSPOT_CHANNEL_EXPLICIT=0
HOTSPOT_CIDR=""
TXPOWER_DBM="18"
KERNEL_BASE_VER=""
SOURCE_DIR=""
SOURCE_TARBALL=""
SOURCE_URL=""
OTA_STATUS_URL="http://127.0.0.1:13147/v1/wifi/status"
IDENTITY_FILE="/etc/doso/hotspot-identity.env"
PROVISION_CONSUMER_IDENTITY=0
ROTATE_PSK=0
QR_OUT_FILE=""
SYNC_AVAHI=0
CHECK_ONLY=0
DRY_RUN=0
SKIP_DRIVER=0
FORCE_REBUILD_DRIVER=0
SKIP_APT=0
SKIP_RELOAD=0
SKIP_WATCHDOG=0

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_BUILD_DIR=""

cleanup() {
  if [[ -n "$TMP_BUILD_DIR" && -d "$TMP_BUILD_DIR" ]]; then
    rm -rf "$TMP_BUILD_DIR"
  fi
}
trap cleanup EXIT

usage() {
  cat << 'EOF'
Usage: sudo bash fix-bcm43569-hotspot.sh [options]

Options:
  --check-only             Audit driver, DHCP, 5 GHz AP, and dual-NIC status without modifying system
  --dry-run                Print planned actions without modifying files, packages, or modules
  --conn NAME              NetworkManager hotspot profile name (default: auto-detect DOSO-Hotspot or dog-hotspot)
  --iface IFACE            Hotspot Wi-Fi interface (default: wlan1)
  --probe-iface IFACE      Secondary Wi-Fi interface for read-only RF beacon verification (default: wlan0)
  --ssid SSID              Hotspot SSID (optional; preserves existing SSID when updating an existing profile)
  --psk PASSPHRASE         Hotspot WPA2 passphrase (optional for existing profile; required only when creating one)
  --provision-consumer-identity
                           Generate/reuse C-end production SSID (DOSO-XXXXXX, 6 unambiguous chars without 0/O/1/I/L)
                           derived from motherboard/device ID; preserves existing profile PSK or applies --psk
                           (pass --rotate-psk to generate a random 10-char per-device PSK)
  --rotate-psk             With --provision-consumer-identity, generate/rotate a random 10-char per-device WPA2 passphrase
  --identity-file PATH     Persisted hotspot identity file (default: /etc/doso/hotspot-identity.env)
  --qr-out PATH            Write standard Wi-Fi QR payload (WIFI:T:WPA;S:...;P:...;;) with 0600 mode for factory label printing
  --sync-avahi             Sync /etc/avahi/services/doso-robot.service with the hotspot SSID (auto-enabled with --provision-consumer-identity)
  --channel CH             Non-DFS 5 GHz channel: auto,36,40,44,48,149,153,157,161,165 (default: auto; prefers 44 when wlan0 uses 149-165, 149 when wlan0 uses 36-48)
  --cidr IP/PREFIX         Hotspot gateway CIDR (optional for existing profile; default on create: 192.168.50.1/24)
  --txpower-dbm DBM        TX power cap in dBm (default: 18)
  --kernel-version X.Y.Z   Upstream Linux version for brcm80211 sources (default: parsed from uname -r)
  --source-dir DIR         Offline directory containing drivers/net/wireless/broadcom/brcm80211 or include/brcmutil/brcmfmac
  --source-tarball FILE    Offline .tar.gz/.tar.xz containing brcm80211 driver sources
  --source-url URL         Custom git repo URL for sparse checkout (default: kernel.org stable, fallback github gregkh/linux)
  --skip-driver            Skip building/installing brcmutil.ko + brcmfmac.ko
  --force-rebuild-driver   Rebuild & re-sign brcmutil.ko + brcmfmac.ko even if updates/ modules exist
  --skip-apt               Do not run apt-get install dnsmasq-base
  --skip-reload            Install modules and depmod without unloading/reloading brcmfmac live
  --skip-watchdog          Do not install/enable doso-hotspot-watchdog.timer
  --ota-url URL            Local doso-ota wifi status URL for verification (default: http://127.0.0.1:13147/v1/wifi/status)
  -h, --help               Show this help
EOF
}

log() {
  printf '[bcm43569-fix] %s\n' "$*"
}

warn() {
  printf '[bcm43569-fix] WARN: %s\n' "$*" >&2
}

fail() {
  printf '[bcm43569-fix] ERROR: %s\n' "$*" >&2
  exit 1
}

run_cmd() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[dry-run]'
    local prev=""
    for arg in "$@"; do
      if [[ "$prev" == "802-11-wireless-security.psk" ]]; then
        printf ' <redacted-psk>'
      else
        printf ' %q' "$arg"
      fi
      prev="$arg"
    done
    printf '\n'
  else
    "$@"
  fi
}

validate_ssid_pattern() {
  local ssid="$1"
  [[ -z "$ssid" ]] && return 0
  if [[ "$ssid" =~ ^DOSO-[A-Za-z0-9_-]{2,24}$ ]]; then
    return 0
  fi
  warn "SSID '$ssid' does not match App auto-discovery pattern ^DOSO-[A-Za-z0-9_-]{2,24}$ (recommended C-end format: DOSO-XXXXXX)."
}

provision_consumer_identity() {
  local conn="$1"
  command -v python3 >/dev/null 2>&1 || fail "python3 is required for --provision-consumer-identity."

  local existing_nm_psk=""
  if [[ -z "$HOTSPOT_PSK" && "$ROTATE_PSK" -eq 0 ]] && command -v nmcli >/dev/null 2>&1; then
    existing_nm_psk="$(nmcli -s -g 802-11-wireless-security.psk connection show id "$conn" 2>/dev/null | head -n 1 || true)"
  fi

  local id_output
  id_output="$(python3 - "$IDENTITY_FILE" "$HOTSPOT_SSID" "$HOTSPOT_PSK" "$ROTATE_PSK" "$DRY_RUN" "$existing_nm_psk" << 'PYEOF'
import hashlib, os, pathlib, re, secrets, shlex, sys

# 31 unambiguous uppercase alphanumeric chars (excludes 0, O, 1, I, L)
ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
CODE_LEN = 6
PSK_LEN = 10

identity_path = pathlib.Path(sys.argv[1])
override_ssid = sys.argv[2].strip()
override_psk = sys.argv[3].strip()
rotate_psk = sys.argv[4] == "1"
dry_run = sys.argv[5] == "1"
existing_nm_psk = sys.argv[6].strip()

def parse_env_value(raw):
    val = raw.strip()
    if len(val) >= 2 and (val[0] in ("'", '"') or val[-1] in ("'", '"')):
        try:
            tokens = shlex.split(val, posix=True)
            if len(tokens) == 1:
                return tokens[0]
        except ValueError:
            pass
        if val[0] == val[-1] and val[0] in ("'", '"'):
            return val[1:-1]
    return val

def format_env_value(val):
    if re.fullmatch(r"[A-Za-z0-9_./:-]+", val):
        return val
    return shlex.quote(val)

existing = {}
if identity_path.is_file():
    for line in identity_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        existing[k.strip()] = parse_env_value(v)

def read_device_seed():
    for ota_env in (
        pathlib.Path("/etc/doso/robot-cloud/ota/ota.env"),
        pathlib.Path("/etc/doso/ota.env"),
    ):
        if ota_env.is_file():
            for line in ota_env.read_text(encoding="utf-8", errors="ignore").splitlines():
                m = re.match(r"^\s*(?:export\s+)?DOSO_(?:OTA_)?DEVICE_ID\s*=\s*(.+?)\s*$", line)
                if m:
                    val = m.group(1).strip().strip('"').strip("'")
                    if val:
                        return f"ota-device-id:{val}"
    mid = pathlib.Path("/etc/machine-id")
    if mid.is_file():
        val = mid.read_text(encoding="utf-8", errors="ignore").strip()
        if val:
            return f"machine-id:{val}"
    mac = pathlib.Path("/sys/class/net/wlan0/address")
    if mac.is_file():
        val = mac.read_text(encoding="utf-8", errors="ignore").strip().lower()
        if val and val != "00:00:00:00:00:00":
            return f"wlan0-mac:{val}"
    return f"random:{secrets.token_hex(16)}"

def derive_code(seed: str) -> str:
    digest = hashlib.sha256(f"doso-hotspot-v1:{seed}".encode("utf-8")).digest()
    val = int.from_bytes(digest[:8], "big")
    chars = []
    base = len(ALPHABET)
    for _ in range(CODE_LEN):
        chars.append(ALPHABET[val % base])
        val //= base
    return "".join(chars)

def gen_psk() -> str:
    return "".join(secrets.choice(ALPHABET) for _ in range(PSK_LEN))

seed = existing.get("DOSO_HOTSPOT_IDENTITY_SOURCE") or read_device_seed()
if override_ssid:
    ssid = override_ssid
elif existing.get("DOSO_HOTSPOT_SSID"):
    ssid = existing["DOSO_HOTSPOT_SSID"]
else:
    ssid = f"DOSO-{derive_code(seed)}"

if override_psk:
    psk = override_psk
elif rotate_psk:
    psk = gen_psk()
elif existing_nm_psk:
    psk = existing_nm_psk
elif existing.get("DOSO_HOTSPOT_PSK"):
    psk = existing["DOSO_HOTSPOT_PSK"]
else:
    psk = ""

if not dry_run:
    identity_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = identity_path.with_suffix(".tmp")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(f"DOSO_HOTSPOT_SSID={format_env_value(ssid)}\n")
        if psk:
            fh.write(f"DOSO_HOTSPOT_PSK={format_env_value(psk)}\n")
        fh.write(f"DOSO_HOTSPOT_IDENTITY_SOURCE={format_env_value(seed.split(':', 1)[0])}\n")
    os.replace(str(tmp), str(identity_path))

print(ssid)
print(psk)
PYEOF
)"

  HOTSPOT_SSID="$(printf '%s\n' "$id_output" | sed -n '1p')"
  HOTSPOT_PSK="$(printf '%s\n' "$id_output" | sed -n '2p')"
  log "Consumer hotspot identity ready: SSID=${HOTSPOT_SSID} (persisted in ${IDENTITY_FILE}, PSK redacted)"

  if [[ -n "$QR_OUT_FILE" ]]; then
    if [[ -z "$HOTSPOT_PSK" ]]; then
      warn "--qr-out requested but no PSK is set (pass --psk or --rotate-psk to export Wi-Fi QR)."
    elif [[ "$DRY_RUN" -eq 1 ]]; then
      log "[dry-run] Write Wi-Fi QR payload for ${HOTSPOT_SSID} to ${QR_OUT_FILE} (0600)"
    else
      python3 - "$QR_OUT_FILE" "$HOTSPOT_SSID" "$HOTSPOT_PSK" << 'PYEOF'
import os, pathlib, sys
qr_path = pathlib.Path(sys.argv[1])
ssid, psk = sys.argv[2], sys.argv[3]
def esc(v: str) -> str:
    return v.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace(":", "\\:")
qr_path.parent.mkdir(parents=True, exist_ok=True)
fd = os.open(str(qr_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as fh:
    fh.write(f"WIFI:T:WPA;S:{esc(ssid)};P:{esc(psk)};;\n")
PYEOF
      log "Wrote Wi-Fi QR label payload to ${QR_OUT_FILE} (mode 0600)."
    fi
  fi
}

sync_avahi_service() {
  local ssid="$1"
  [[ -n "$ssid" ]] || return 0
  local svc="/etc/avahi/services/doso-robot.service"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log "[dry-run] Sync Avahi mDNS service ${svc} with name/ap=${ssid}"
    return 0
  fi
  if [[ ! -d /etc/avahi/services ]]; then
    warn "Avahi services directory /etc/avahi/services not found; skipping mDNS sync."
    return 0
  fi
  local dev_id="$ssid"
  if [[ -f /etc/doso/ota.env ]]; then
    local ota_id
    ota_id="$(grep -E '^[[:space:]]*(export[[:space:]]+)?(DOSO_OTA_DEVICE_ID|DOSO_DEVICE_ID)=' /etc/doso/ota.env 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d "\"'[:space:]" || true)"
    [[ -n "$ota_id" ]] && dev_id="$ota_id"
  fi
  cat > "$svc" << EOF
<?xml version="1.0" standalone='no'?><!--*-nxml-*-->
<!DOCTYPE service-group SYSTEM "avahi-service.dtd">
<service-group>
  <name replace-wildcards="no">${ssid}</name>
  <service protocol="ipv4">
    <type>_doso-robot._tcp</type>
    <port>13145</port>
    <txt-record>v=1</txt-record>
    <txt-record>id=${dev_id}</txt-record>
    <txt-record>name=${ssid}</txt-record>
    <txt-record>ap=${ssid}</txt-record>
    <txt-record>vport=5050</txt-record>
    <txt-record>transport=lan-dev</txt-record>
  </service>
</service-group>
EOF
  chmod 0644 "$svc"
  chown root:root "$svc"
  if systemctl is-active --quiet avahi-daemon.service 2>/dev/null; then
    systemctl reload avahi-daemon.service >/dev/null 2>&1 || systemctl restart avahi-daemon.service >/dev/null 2>&1 || true
  fi
  log "Synced Avahi mDNS service ${svc} (name=${ssid}, ap=${ssid})."
}

validate_channel() {
  case "$1" in
    auto|36|40|44|48|149|153|157|161|165) return 0 ;;
    *) fail "Unsupported --channel '$1'. Use auto or a non-DFS 5 GHz channel (36,40,44,48,149,153,157,161,165)." ;;
  esac
}

resolve_hotspot_channel() {
  if [[ "$HOTSPOT_CHANNEL" != "auto" ]]; then
    return 0
  fi
  local probe_freq=""
  if command -v iw >/dev/null 2>&1 && [[ -n "$PROBE_IFACE" ]]; then
    probe_freq="$(iw dev "$PROBE_IFACE" link 2>/dev/null | awk '/freq:/ {split($2, a, "."); print a[1]; exit}' || true)"
  fi
  # Avoid co-channel self-jamming with PROBE_IFACE (wlan0):
  #   - When PROBE_IFACE uses the upper 5 GHz band (5735-5835 MHz), place AP on ch 44 (5220 MHz, >500 MHz isolation).
  #   - When PROBE_IFACE uses the lower 5 GHz band (5170-5250 MHz), place AP on ch 149 (5745 MHz).
  if [[ "$probe_freq" =~ ^[0-9]+$ ]] && (( probe_freq >= 5735 && probe_freq <= 5835 )); then
    HOTSPOT_CHANNEL="44"
    log "Auto-selected 5 GHz channel 44 (5220 MHz) to avoid co-channel interference with ${PROBE_IFACE} (${probe_freq} MHz)."
  elif [[ "$probe_freq" =~ ^[0-9]+$ ]] && (( probe_freq >= 5170 && probe_freq <= 5250 )); then
    HOTSPOT_CHANNEL="149"
    log "Auto-selected 5 GHz channel 149 (5745 MHz) to avoid co-channel interference with ${PROBE_IFACE} (${probe_freq} MHz)."
  else
    HOTSPOT_CHANNEL="44"
    log "Auto-selected default 5 GHz non-DFS channel 44 (5220 MHz)."
  fi
}

validate_positive_int() {
  local name="$1" val="$2" min="$3" max="$4"
  if [[ ! "$val" =~ ^[0-9]+$ ]] || (( val < min || val > max )); then
    fail "Invalid $name '$val' (expected integer in [$min, $max])."
  fi
}

detect_hotspot_conn() {
  if [[ -n "$HOTSPOT_CONN" ]]; then
    echo "$HOTSPOT_CONN"
    return 0
  fi
  if command -v nmcli >/dev/null 2>&1; then
    local existing
    existing="$(nmcli -t -f NAME connection show 2>/dev/null || true)"
    if grep -Fxq "DOSO-Hotspot" <<< "$existing"; then
      echo "DOSO-Hotspot"
      return 0
    fi
    if grep -Fxq "dog-hotspot" <<< "$existing"; then
      echo "dog-hotspot"
      return 0
    fi
  fi
  echo "DOSO-Hotspot"
}

check_only_audit() {
  local krel="$1"
  local conn="$2"
  local failures=0

  log "=== BCM43569 Hotspot Audit (kernel=$krel, iface=$HOTSPOT_IFACE, conn=$conn) ==="

  if command -v lsusb >/dev/null 2>&1 && lsusb -d 0a5c:0bdc >/dev/null 2>&1; then
    log "PASS: USB adapter 0a5c:0bdc (BCM43569) detected"
  else
    warn "USB adapter 0a5c:0bdc not detected via lsusb"
  fi

  local mod_util mod_fmac
  mod_util="$(modinfo -k "$krel" -n brcmutil 2>/dev/null || true)"
  mod_fmac="$(modinfo -k "$krel" -n brcmfmac 2>/dev/null || true)"
  if [[ "$mod_util" == *"/updates/brcmutil.ko"* && "$mod_fmac" == *"/updates/brcmfmac.ko"* ]]; then
    log "PASS: Paired override modules active ($mod_util, $mod_fmac)"
  else
    warn "FAIL: Override modules not both in updates/ (brcmutil=$mod_util, brcmfmac=$mod_fmac)"
    failures=$((failures + 1))
  fi

  if command -v dnsmasq >/dev/null 2>&1; then
    log "PASS: dnsmasq binary present ($(command -v dnsmasq))"
  else
    warn "FAIL: dnsmasq binary missing (install dnsmasq-base)"
    failures=$((failures + 1))
  fi

  if command -v ss >/dev/null 2>&1 && ss -ulnp 2>/dev/null | grep -Eq ':67\b'; then
    log "PASS: DHCP server listening on UDP :67"
  else
    warn "FAIL: No DHCP listener on UDP :67"
    failures=$((failures + 1))
  fi

  if command -v iw >/dev/null 2>&1 && iw dev "$HOTSPOT_IFACE" info >/dev/null 2>&1; then
    local iw_info ps_state
    iw_info="$(iw dev "$HOTSPOT_IFACE" info 2>/dev/null || true)"
    ps_state="$(iw dev "$HOTSPOT_IFACE" get power_save 2>/dev/null || true)"
    if grep -q "type AP" <<< "$iw_info" && grep -Eq "channel (36|40|44|48|149|153|157|161|165) " <<< "$iw_info"; then
      log "PASS: $HOTSPOT_IFACE active in 5 GHz AP mode ($(grep -E 'ssid|channel|txpower' <<< "$iw_info" | tr '\n' ' '))"
    else
      warn "FAIL: $HOTSPOT_IFACE is not in 5 GHz non-DFS AP mode"
      failures=$((failures + 1))
    fi
    if grep -qi "off" <<< "$ps_state"; then
      log "PASS: $HOTSPOT_IFACE power_save is off"
    else
      warn "FAIL: $HOTSPOT_IFACE power_save is not off ($ps_state)"
      failures=$((failures + 1))
    fi
    local ap_freq_audit probe_freq_audit
    ap_freq_audit="$(awk '/^[[:space:]]*channel / {gsub(/[()]/, "", $3); print $3; exit}' <<< "$iw_info" || true)"
    probe_freq_audit="$(iw dev "$PROBE_IFACE" link 2>/dev/null | awk '/freq:/ {split($2, a, "."); print a[1]; exit}' || true)"
    if [[ "$ap_freq_audit" =~ ^[0-9]+$ && "$probe_freq_audit" =~ ^[0-9]+$ ]]; then
      if (( ap_freq_audit == probe_freq_audit )) \
        || (( ap_freq_audit >= 5735 && ap_freq_audit <= 5815 && probe_freq_audit >= 5735 && probe_freq_audit <= 5815 )) \
        || (( ap_freq_audit >= 5170 && ap_freq_audit <= 5250 && probe_freq_audit >= 5170 && probe_freq_audit <= 5250 )); then
        warn "WARN: Co-channel overlap detected between ${HOTSPOT_IFACE} (${ap_freq_audit} MHz) and ${PROBE_IFACE} (${probe_freq_audit} MHz); re-run with --channel auto to isolate bands."
      fi
    fi
  else
    warn "FAIL: Wi-Fi interface $HOTSPOT_IFACE not present"
    failures=$((failures + 1))
  fi

  if [[ -x /etc/NetworkManager/dispatcher.d/99-doso-wlan1-txpower ]]; then
    log "PASS: TX power dispatcher hook installed"
  else
    warn "FAIL: /etc/NetworkManager/dispatcher.d/99-doso-wlan1-txpower missing"
    failures=$((failures + 1))
  fi

  if [[ -x /usr/local/sbin/doso-hotspot-watchdog.sh ]] \
    && systemctl is-enabled --quiet doso-hotspot-watchdog.timer 2>/dev/null \
    && systemctl is-active --quiet doso-hotspot-watchdog.timer 2>/dev/null; then
    log "PASS: doso-hotspot-watchdog.timer enabled and active"
  else
    warn "FAIL: doso-hotspot-watchdog.timer or /usr/local/sbin/doso-hotspot-watchdog.sh missing/inactive"
    failures=$((failures + 1))
  fi

  if [[ -x /usr/local/sbin/doso-hotspot-watchdog.sh ]]; then
    if /usr/local/sbin/doso-hotspot-watchdog.sh --check-only --conn "$conn" --iface "$HOTSPOT_IFACE" --probe "$PROBE_IFACE"; then
      log "PASS: Live RF beacon & AP watchdog audit passed"
    else
      warn "FAIL: Live RF beacon & AP watchdog audit failed (possible silent beacon stall)"
      failures=$((failures + 1))
    fi
  elif [[ -n "$PROBE_IFACE" ]] && ip link show dev "$PROBE_IFACE" 2>/dev/null | head -n 1 | grep -Eq '<[^>]*\bUP\b[^>]*>'; then
    local ap_bssid ap_freq scan_out
    ap_bssid="$(iw dev "$HOTSPOT_IFACE" info 2>/dev/null | awk '/^[[:space:]]*addr / {print tolower($2); exit}' || true)"
    ap_freq="$(iw dev "$HOTSPOT_IFACE" info 2>/dev/null | awk '/^[[:space:]]*channel / {gsub(/[()]/, "", $3); print $3; exit}' || true)"
    if [[ -n "$ap_bssid" && -n "$ap_freq" ]]; then
      scan_out="$(timeout 8 iw dev "$PROBE_IFACE" scan freq "$ap_freq" 2>/dev/null || true)"
      if [[ -n "$scan_out" ]]; then
        if grep -iqE "^BSS ${ap_bssid}\b" <<< "$scan_out"; then
          log "PASS: Live RF beacon seen on ${PROBE_IFACE} (${ap_bssid} @ ${ap_freq} MHz)"
        else
          warn "FAIL: Silent beacon stall (${PROBE_IFACE} did not see ${ap_bssid} on ${ap_freq} MHz)"
          failures=$((failures + 1))
        fi
      fi
    fi
  fi

  if [[ -x /etc/NetworkManager/dispatcher.d/99-doso-prevent-self-loop ]]; then
    log "PASS: Same-SSID STA self-loop dispatcher guard installed"
  else
    warn "FAIL: /etc/NetworkManager/dispatcher.d/99-doso-prevent-self-loop missing"
    failures=$((failures + 1))
  fi

  if ! guard_same_ssid_sta_profiles "$conn" 0; then
    failures=$((failures + 1))
  fi

  if command -v curl >/dev/null 2>&1; then
    local ota_json
    ota_json="$(curl -fsS --max-time 3 "$OTA_STATUS_URL" 2>/dev/null || true)"
    if [[ -n "$ota_json" ]]; then
      if grep -q '"mode":"dual"' <<< "$ota_json"; then
        log "PASS: doso-ota reports mode=dual"
      else
        warn "INFO: doso-ota status: $ota_json"
      fi
    fi
  fi

  if (( failures > 0 )); then
    fail "Audit failed with $failures issue(s)."
  fi
  log "SUCCESS: All BCM43569 hotspot checks passed."
  exit 0
}

resolve_brcm80211_sources() {
  local work_dir="$1"
  local base_ver="$2"
  local src_root=""

  if [[ -n "$SOURCE_DIR" ]]; then
    if [[ -d "$SOURCE_DIR/drivers/net/wireless/broadcom/brcm80211" ]]; then
      src_root="$SOURCE_DIR/drivers/net/wireless/broadcom/brcm80211"
    elif [[ -d "$SOURCE_DIR/brcmutil" && -d "$SOURCE_DIR/brcmfmac" && -d "$SOURCE_DIR/include" ]]; then
      src_root="$SOURCE_DIR"
    else
      fail "--source-dir '$SOURCE_DIR' does not contain include/, brcmutil/, and brcmfmac/."
    fi
    cp -a "$src_root/." "$work_dir/brcm80211/"
    return 0
  fi

  if [[ -n "$SOURCE_TARBALL" ]]; then
    [[ -f "$SOURCE_TARBALL" ]] || fail "--source-tarball '$SOURCE_TARBALL' not found."
    mkdir -p "$work_dir/extract"
    tar -xf "$SOURCE_TARBALL" -C "$work_dir/extract"
    local found_fmac
    found_fmac="$(find "$work_dir/extract" -maxdepth 6 -type d -name brcmfmac | head -n 1 || true)"
    [[ -n "$found_fmac" ]] || fail "Could not find brcmfmac directory inside $SOURCE_TARBALL."
    src_root="$(dirname "$found_fmac")"
    [[ -d "$src_root/brcmutil" && -d "$src_root/include" ]] || fail "Tarball missing sibling brcmutil/ or include/ next to $found_fmac."
    cp -a "$src_root/." "$work_dir/brcm80211/"
    return 0
  fi

  command -v git >/dev/null 2>&1 || fail "git is required to fetch upstream Linux v${base_ver} brcm80211 sources (or pass --source-dir / --source-tarball)."
  local urls=()
  if [[ -n "$SOURCE_URL" ]]; then
    urls+=("$SOURCE_URL")
  elif [[ -n "${BRCM80211_SOURCE_URL:-}" ]]; then
    urls+=("$BRCM80211_SOURCE_URL")
  else
    urls+=(
      "https://git.kernel.org/pub/scm/linux/kernel/git/stable/linux.git"
      "https://github.com/gregkh/linux.git"
    )
  fi

  local fetched=0
  for url in "${urls[@]}"; do
    log "Fetching sparse upstream Linux v${base_ver} brcm80211 sources from $url ..."
    rm -rf "$work_dir/linux-sparse"
    if git clone --depth 1 --filter=blob:none --no-checkout --branch "v${base_ver}" "$url" "$work_dir/linux-sparse" >/dev/null 2>&1; then
      if git -C "$work_dir/linux-sparse" sparse-checkout init --cone >/dev/null 2>&1 \
        && git -C "$work_dir/linux-sparse" sparse-checkout set drivers/net/wireless/broadcom/brcm80211 >/dev/null 2>&1 \
        && git -C "$work_dir/linux-sparse" checkout "v${base_ver}" >/dev/null 2>&1; then
        cp -a "$work_dir/linux-sparse/drivers/net/wireless/broadcom/brcm80211/." "$work_dir/brcm80211/"
        fetched=1
        break
      fi
    fi
    warn "Sparse fetch failed from $url, trying next source..."
  done

  [[ "$fetched" -eq 1 ]] || fail "Unable to fetch upstream Linux v${base_ver} brcm80211 sources. Provide --source-dir or --source-tarball."
}

ensure_rdk_header_tools() {
  local kdir="$1"
  local krel="$2"

  [[ -d "$kdir" ]] || fail "Kernel headers directory not found: $kdir"
  [[ -f "$kdir/certs/module_signature.pem" ]] || fail "Kernel module signing private key missing: $kdir/certs/module_signature.pem"
  [[ -f "$kdir/certs/signing_key.x509" ]] || fail "Kernel module signing x509 cert missing: $kdir/certs/signing_key.x509"

  if [[ "$DRY_RUN" -eq 1 ]]; then
    log "[dry-run] Prepare native scripts_basic, scripts/mod, scripts/sign-file in $kdir while preserving UTS_RELEASE=$krel"
    return 0
  fi

  local uts_h="$kdir/include/generated/utsrelease.h"
  local krel_f="$kdir/include/config/kernel.release"
  local orig_uts=""
  local orig_krel=""
  [[ -f "$uts_h" ]] && orig_uts="$(cat "$uts_h")"
  [[ -f "$krel_f" ]] && orig_krel="$(cat "$krel_f")"

  if [[ ! -x "$kdir/scripts/basic/fixdep" ]] || ! "$kdir/scripts/basic/fixdep" >/dev/null 2>&1; then
    log "Rebuilding native scripts_basic in $kdir ..."
    make -C "$kdir" scripts_basic >/dev/null
  fi
  if [[ ! -x "$kdir/scripts/mod/modpost" ]] || ! "$kdir/scripts/mod/modpost" -h >/dev/null 2>&1; then
    log "Rebuilding native scripts/mod in $kdir ..."
    make -C "$kdir" scripts/mod/ >/dev/null
  fi

  # RDK cross-compiled linux-headers may strip the -DR-4.0.5-... suffix during make scripts;
  # restore the exact running UTS_RELEASE so modpost embeds matching vermagic.
  mkdir -p "$(dirname "$uts_h")" "$(dirname "$krel_f")"
  if [[ -n "$orig_uts" && "$orig_uts" == *"$krel"* ]]; then
    printf '%s\n' "$orig_uts" > "$uts_h"
  else
    printf '#define UTS_RELEASE "%s"\n' "$krel" > "$uts_h"
  fi
  if [[ -n "$orig_krel" && "$orig_krel" == "$krel" ]]; then
    printf '%s\n' "$orig_krel" > "$krel_f"
  else
    printf '%s\n' "$krel" > "$krel_f"
  fi

  if [[ ! -x "$kdir/scripts/sign-file" ]] || ! ("$kdir/scripts/sign-file" 2>&1 || true) | grep -q "Usage:"; then
    [[ -f "$kdir/scripts/sign-file.c" ]] || fail "Cannot build sign-file: $kdir/scripts/sign-file.c missing."
    log "Building native scripts/sign-file ..."
    gcc -O2 "$kdir/scripts/sign-file.c" -lcrypto -o "$kdir/scripts/sign-file"
  fi
}

build_and_install_driver() {
  local krel="$1"
  local kdir="/usr/src/linux-headers-${krel}"
  local updates_dir="/lib/modules/${krel}/updates"

  if [[ "$FORCE_REBUILD_DRIVER" -eq 0 ]]; then
    local mod_util mod_fmac
    mod_util="$(modinfo -k "$krel" -n brcmutil 2>/dev/null || true)"
    mod_fmac="$(modinfo -k "$krel" -n brcmfmac 2>/dev/null || true)"
    if [[ "$mod_util" == "${updates_dir}/brcmutil.ko" && "$mod_fmac" == "${updates_dir}/brcmfmac.ko" ]]; then
      log "Paired override modules already installed in $updates_dir (use --force-rebuild-driver to rebuild)."
      return 0
    fi
  fi

  ensure_rdk_header_tools "$kdir" "$krel"

  if [[ "$DRY_RUN" -eq 1 ]]; then
    log "[dry-run] Fetch Linux v${KERNEL_BASE_VER} brcm80211, build paired brcmutil.ko + brcmfmac.ko, strip --strip-debug, sign sha512, install to $updates_dir, run depmod -a"
    return 0
  fi

  TMP_BUILD_DIR="$(mktemp -d /tmp/doso-bcm43569-build.XXXXXX)"
  mkdir -p "$TMP_BUILD_DIR/brcm80211"
  resolve_brcm80211_sources "$TMP_BUILD_DIR" "$KERNEL_BASE_VER"

  local src="$TMP_BUILD_DIR/brcm80211"
  local bcmsdh="$src/brcmfmac/bcmsdh.c"
  if [[ -f "$bcmsdh" ]] && ! grep -q "ifndef SDIO_DEVICE_ID_BROADCOM_CYPRESS_89359" "$bcmsdh"; then
    python3 - "$bcmsdh" << 'PYEOF'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
txt = p.read_text(encoding="utf-8")
guard = (
    "#ifndef SDIO_DEVICE_ID_BROADCOM_CYPRESS_89359\n"
    "#define SDIO_DEVICE_ID_BROADCOM_CYPRESS_89359 0x4355\n"
    "#endif\n"
)
marker = "#include <linux/mmc/sdio_ids.h>\n"
if marker in txt:
    txt = txt.replace(marker, marker + guard, 1)
else:
    txt = guard + txt
p.write_text(txt, encoding="utf-8")
PYEOF
  fi

  local jobs
  jobs="$(nproc 2>/dev/null || echo 4)"

  log "Building matching brcmutil.ko for $krel ..."
  make -C "$kdir" M="$src/brcmutil" \
    EXTRA_CFLAGS="-I$src/include" \
    CONFIG_BRCMUTIL=m \
    -j"$jobs" modules

  log "Building matching brcmfmac.ko for $krel ..."
  make -C "$kdir" M="$src/brcmfmac" \
    KBUILD_EXTRA_SYMBOLS="$src/brcmutil/Module.symvers" \
    EXTRA_CFLAGS="-I$src/include -I$src/brcmfmac" \
    CONFIG_BRCMFMAC=m \
    CONFIG_BRCMFMAC_USB=y \
    CONFIG_BRCMFMAC_SDIO=y \
    CONFIG_BRCMFMAC_PCIE=y \
    CONFIG_BRCMFMAC_PROTO_BCDC=y \
    CONFIG_BRCMFMAC_PROTO_MSGBUF=y \
    -j"$jobs" modules

  local util_ko="$src/brcmutil/brcmutil.ko"
  local fmac_ko="$src/brcmfmac/brcmfmac.ko"
  [[ -f "$util_ko" && -f "$fmac_ko" ]] || fail "Build did not produce both brcmutil.ko and brcmfmac.ko."

  # Strip debug symbols BEFORE signing (stripping after signing invalidates PKCS#7 signature).
  strip --strip-debug "$util_ko" "$fmac_ko"

  log "Signing brcmutil.ko and brcmfmac.ko with RDK kernel build key (sha512) ..."
  "$kdir/scripts/sign-file" sha512 \
    "$kdir/certs/module_signature.pem" \
    "$kdir/certs/signing_key.x509" \
    "$util_ko"
  "$kdir/scripts/sign-file" sha512 \
    "$kdir/certs/module_signature.pem" \
    "$kdir/certs/signing_key.x509" \
    "$fmac_ko"

  for ko in "$util_ko" "$fmac_ko"; do
    local vm signer
    vm="$(modinfo -F vermagic "$ko")"
    signer="$(modinfo -F signer "$ko")"
    if [[ "$vm" != "${krel} "* ]]; then
      fail "vermagic mismatch in $ko: got '$vm', expected prefix '${krel} '."
    fi
    if [[ -z "$signer" ]]; then
      fail "Missing module signature in $ko after sign-file."
    fi
    log "Verified $(basename "$ko"): vermagic='$vm', signer='$signer'"
  done

  mkdir -p "$updates_dir"
  install -m 0644 "$util_ko" "${updates_dir}/brcmutil.ko"
  install -m 0644 "$fmac_ko" "${updates_dir}/brcmfmac.ko"
  depmod -a "$krel"

  local resolved_util resolved_fmac
  resolved_util="$(modinfo -k "$krel" -n brcmutil)"
  resolved_fmac="$(modinfo -k "$krel" -n brcmfmac)"
  if [[ "$resolved_util" != "${updates_dir}/brcmutil.ko" || "$resolved_fmac" != "${updates_dir}/brcmfmac.ko" ]]; then
    fail "depmod resolution check failed (brcmutil=$resolved_util, brcmfmac=$resolved_fmac)."
  fi
  log "Installed signed override modules to $updates_dir."

  if [[ "$SKIP_RELOAD" -eq 0 ]]; then
    log "Reloading brcmutil + brcmfmac (wlan0 stays untouched) ..."
    modprobe -r brcmfmac brcmutil 2>/dev/null || true
    sleep 1
    modprobe brcmfmac
    sleep 3
  fi
}

ensure_dnsmasq_base() {
  if command -v dnsmasq >/dev/null 2>&1; then
    log "dnsmasq already installed: $(command -v dnsmasq)"
    return 0
  fi
  if [[ "$SKIP_APT" -eq 1 ]]; then
    warn "dnsmasq binary missing and --skip-apt was set; DHCP on $HOTSPOT_IFACE will not start."
    return 0
  fi
  log "Installing dnsmasq-base (--no-install-recommends, preserving systemd-resolved) ..."
  run_cmd env DEBIAN_FRONTEND=noninteractive apt-get update -qq
  run_cmd env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends dnsmasq-base
}

install_txpower_and_usb_guards() {
  local txpower_mbm=$(( TXPOWER_DBM * 100 ))
  local disp="/etc/NetworkManager/dispatcher.d/99-doso-wlan1-txpower"

  log "Installing NetworkManager TX power cap ($HOTSPOT_IFACE -> ${TXPOWER_DBM} dBm / ${txpower_mbm} mBm) ..."
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log "[dry-run] Write $disp (IFACE=$HOTSPOT_IFACE, txpower fixed $txpower_mbm) and enable NetworkManager-dispatcher.service"
  else
    mkdir -p "$(dirname "$disp")"
    cat > "$disp" << EOF
#!/bin/bash
IFACE="\$1"
ACTION="\$2"
if [ "\$IFACE" = "${HOTSPOT_IFACE}" ] && { [ "\$ACTION" = "up" ] || [ "\$ACTION" = "connectivity-change" ]; }; then
  /usr/sbin/iw dev "${HOTSPOT_IFACE}" set txpower fixed ${txpower_mbm} 2>/dev/null || true
fi
EOF
    chmod 0755 "$disp"
    chown root:root "$disp"
    systemctl enable NetworkManager-dispatcher.service >/dev/null 2>&1 || true
  fi

  local nm_ps_dropin="/etc/NetworkManager/conf.d/99-doso-wifi-powersave-off.conf"
  local nm_ps_default="/etc/NetworkManager/conf.d/default-wifi-powersave-on.conf"
  log "Disabling Wi-Fi power_save globally and on ${PROBE_IFACE} + rtw88_pci ASPM ..."
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log "[dry-run] Write ${nm_ps_dropin} (wifi.powersave = 2), disable power_save on ${PROBE_IFACE}, and add options rtw88_pci disable_aspm=y"
  else
    if [[ -d /etc/NetworkManager/conf.d ]]; then
      printf '[connection]\nwifi.powersave = 2\n' > "$nm_ps_dropin"
      chmod 0644 "$nm_ps_dropin"
      chown root:root "$nm_ps_dropin"
      if [[ -f "$nm_ps_default" ]] && grep -Eq '^\s*wifi\.powersave\s*=\s*3\b' "$nm_ps_default" 2>/dev/null; then
        printf '[connection]\nwifi.powersave = 2\n' > "$nm_ps_default"
        chmod 0644 "$nm_ps_default"
      fi
      nmcli general reload conf >/dev/null 2>&1 || true
    fi
    if [[ -n "$PROBE_IFACE" ]] && command -v iw >/dev/null 2>&1 && iw dev "$PROBE_IFACE" info >/dev/null 2>&1; then
      iw dev "$PROBE_IFACE" set power_save off 2>/dev/null || true
      local probe_conn
      probe_conn="$(nmcli -t -f DEVICE,CONNECTION dev status 2>/dev/null | awk -F: -v dev="$PROBE_IFACE" '$1==dev {print $2; exit}' || true)"
      if [[ -n "$probe_conn" && "$probe_conn" != "--" ]]; then
        nmcli connection modify id "$probe_conn" 802-11-wireless.powersave 2 2>/dev/null || true
      fi
    fi
    if [[ -d /sys/module/rtw88_pci || -f /etc/modprobe.d/rtw88.conf ]] && [[ -d /etc/modprobe.d ]]; then
      touch /etc/modprobe.d/rtw88.conf
      grep -Eq '^\s*options\s+rtw88_core\s+disable_lps_deep=y\b' /etc/modprobe.d/rtw88.conf 2>/dev/null \
        || printf 'options rtw88_core disable_lps_deep=y\n' >> /etc/modprobe.d/rtw88.conf
      grep -Eq '^\s*options\s+rtw88_pci\s+disable_aspm=y\b' /etc/modprobe.d/rtw88.conf 2>/dev/null \
        || printf 'options rtw88_pci disable_aspm=y\n' >> /etc/modprobe.d/rtw88.conf
      chmod 0644 /etc/modprobe.d/rtw88.conf
    fi
  fi

  local loop_disp="/etc/NetworkManager/dispatcher.d/99-doso-prevent-self-loop"
  local loop_src="${SCRIPT_DIR}/configs/99-doso-prevent-self-loop"
  log "Installing NetworkManager anti-self-loop guard ($loop_disp, AP_IFACE=${HOTSPOT_IFACE}) ..."
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log "[dry-run] Write $loop_disp to disconnect any STA interface associating with $HOTSPOT_IFACE"
  else
    mkdir -p "$(dirname "$loop_disp")"
    if [[ -f "$loop_src" ]]; then
      sed "s|AP_IFACE=\"\${DOSO_WIFI_AP_IFACE:-wlan1}\"|AP_IFACE=\"\${DOSO_WIFI_AP_IFACE:-${HOTSPOT_IFACE}}\"|" "$loop_src" | tr -d '\r' > "$loop_disp"
    else
      cat > "$loop_disp" << EOF
#!/bin/bash
IFACE="\$1"
ACTION="\$2"
AP_IFACE="\${DOSO_WIFI_AP_IFACE:-${HOTSPOT_IFACE}}"
[ "\$IFACE" = "\$AP_IFACE" ] && exit 0
case "\$ACTION" in up|dhcp4-change|connectivity-change) ;; *) exit 0 ;; esac
[ -d "/sys/class/net/\${AP_IFACE}" ] || exit 0
/usr/sbin/iw dev "\$AP_IFACE" info 2>/dev/null | grep -q "type AP" || exit 0
AP_MAC="\$(tr '[:upper:]' '[:lower:]' < "/sys/class/net/\${AP_IFACE}/address" 2>/dev/null || true)"
AP_SSID="\$(/usr/sbin/iw dev "\$AP_IFACE" info 2>/dev/null | awk '/ssid / {\$1=""; sub(/^ /, ""); print tolower(\$0)}' | head -n 1)"
AP_IP="\$(/usr/sbin/ip -4 -o addr show dev "\$AP_IFACE" 2>/dev/null | awk '{print \$4}' | head -n 1)"
AP_PREFIX="\${AP_IP%.*}."
STA_LINK="\$(/usr/sbin/iw dev "\$IFACE" link 2>/dev/null || true)"
STA_BSSID="\$(echo "\$STA_LINK" | awk '/Connected to/ {print tolower(\$3)}' | head -n 1)"
STA_SSID="\$(echo "\$STA_LINK" | awk '/SSID:/ {\$1=""; sub(/^ /, ""); print tolower(\$0)}' | head -n 1)"
STA_IP="\$(/usr/sbin/ip -4 -o addr show dev "\$IFACE" 2>/dev/null | awk '{print \$4}' | cut -d/ -f1 | head -n 1)"
SELF_LOOP=0
if [ -n "\$AP_MAC" ] && [ -n "\$STA_BSSID" ]; then
  if [ "\$AP_MAC" = "\$STA_BSSID" ]; then
    SELF_LOOP=1
  fi
elif [ -z "\$STA_BSSID" ] && [ -n "\$AP_SSID" ] && [ -n "\$STA_SSID" ] && [ "\$AP_SSID" = "\$STA_SSID" ] \
  && [ -n "\$AP_IP" ] && [ -n "\$STA_IP" ] && [ "\${STA_IP#\${AP_PREFIX}}" != "\$STA_IP" ]; then
  SELF_LOOP=1
fi
if [ "\$SELF_LOOP" -eq 1 ]; then
  logger -t doso-wifi-guard "Blocking self-hotspot loop on \${IFACE}" || true
  [ -n "\${CONNECTION_UUID:-}" ] && /usr/bin/nmcli con modify uuid "\$CONNECTION_UUID" connection.autoconnect no 2>/dev/null || true
  /usr/bin/nmcli dev disconnect "\$IFACE" 2>/dev/null || true
elif [ -n "\$AP_IP" ] && [ -n "\$STA_IP" ] && [ "\${STA_IP#\${AP_PREFIX}}" != "\$STA_IP" ]; then
  logger -t doso-wifi-guard "Warning: \${IFACE} shares subnet with \${AP_IFACE} but BSSID differs; keeping external STA connected" || true
fi
EOF
    fi
    chmod 0755 "$loop_disp"
    chown root:root "$loop_disp"
    systemctl enable NetworkManager-dispatcher.service >/dev/null 2>&1 || true
  fi

  local udev_src="${SCRIPT_DIR}/configs/99-doso-usb-no-autosuspend.rules"
  if [[ -f "$udev_src" && ! -f /etc/udev/rules.d/99-doso-usb-no-autosuspend.rules ]]; then
    log "Installing USB no-autosuspend udev rule ..."
    if [[ "$DRY_RUN" -eq 1 ]]; then
      log "[dry-run] Install $udev_src -> /etc/udev/rules.d/99-doso-usb-no-autosuspend.rules"
    else
      tr -d '\r' < "$udev_src" > /etc/udev/rules.d/99-doso-usb-no-autosuspend.rules
      chmod 0644 /etc/udev/rules.d/99-doso-usb-no-autosuspend.rules
      udevadm control --reload-rules || true
    fi
  fi

  local usb_svc_src="${SCRIPT_DIR}/configs/doso-usb-stability.service"
  local usb_svc_dst="/etc/systemd/system/doso-usb-stability.service"
  log "Ensuring USB stability tuning (usbcore.autosuspend=-1, usbfs_memory_mb=256) ..."
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log "[dry-run] Install ${usb_svc_dst} and enable --now doso-usb-stability.service"
  else
    if [[ -f "$usb_svc_src" ]]; then
      tr -d '\r' < "$usb_svc_src" > "$usb_svc_dst"
    else
      cat > "$usb_svc_dst" << EOF
[Unit]
Description=DOSO USB & Wi-Fi Hotspot Power Stability Tuning
After=local-fs.target systemd-udevd.service NetworkManager.service
Wants=NetworkManager.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/bash -c "echo -1 > /sys/module/usbcore/parameters/autosuspend; echo 256 > /sys/module/usbcore/parameters/usbfs_memory_mb; for f in /sys/bus/usb/devices/*/power/control; do echo on > \"\$f\" 2>/dev/null || true; done; /usr/sbin/iw dev ${HOTSPOT_IFACE} set txpower fixed ${txpower_mbm} 2>/dev/null || true"

[Install]
WantedBy=multi-user.target
EOF
    fi
    chmod 0644 "$usb_svc_dst"
    chown root:root "$usb_svc_dst"
    systemctl daemon-reload
    systemctl enable --now doso-usb-stability.service >/dev/null 2>&1 || true
  fi
}

install_hotspot_watchdog() {
  local conn="$1"
  local wd_src="${SCRIPT_DIR}/configs/doso-hotspot-watchdog.sh"
  local svc_src="${SCRIPT_DIR}/configs/doso-hotspot-watchdog.service"
  local tmr_src="${SCRIPT_DIR}/configs/doso-hotspot-watchdog.timer"
  local wd_dst="/usr/local/sbin/doso-hotspot-watchdog.sh"
  local svc_dst="/etc/systemd/system/doso-hotspot-watchdog.service"
  local tmr_dst="/etc/systemd/system/doso-hotspot-watchdog.timer"
  local env_dst="/etc/doso/hotspot-watchdog.env"

  [[ -f "$wd_src" ]] || fail "Watchdog script missing: $wd_src"
  [[ -f "$svc_src" ]] || fail "Watchdog service unit missing: $svc_src"
  [[ -f "$tmr_src" ]] || fail "Watchdog timer unit missing: $tmr_src"

  log "Installing hotspot beacon self-heal watchdog (doso-hotspot-watchdog.timer, probe=${PROBE_IFACE}) ..."
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log "[dry-run] Install ${wd_dst}, ${svc_dst}, ${tmr_dst}, write ${env_dst} (HOTSPOT_CONN=${conn}, HOTSPOT_IFACE=${HOTSPOT_IFACE}, PROBE_IFACE=${PROBE_IFACE}, TXPOWER_DBM=${TXPOWER_DBM}), enable --now doso-hotspot-watchdog.timer"
    return 0
  fi

  mkdir -p "$(dirname "$wd_dst")" "$(dirname "$env_dst")"
  tr -d '\r' < "$wd_src" > "$wd_dst"
  chmod 0755 "$wd_dst"
  chown root:root "$wd_dst"

  tr -d '\r' < "$svc_src" > "$svc_dst"
  chmod 0644 "$svc_dst"
  chown root:root "$svc_dst"

  tr -d '\r' < "$tmr_src" > "$tmr_dst"
  chmod 0644 "$tmr_dst"
  chown root:root "$tmr_dst"

  cat > "$env_dst" << EOF
HOTSPOT_CONN="${conn}"
HOTSPOT_IFACE="${HOTSPOT_IFACE}"
PROBE_IFACE="${PROBE_IFACE}"
TXPOWER_DBM="${TXPOWER_DBM}"
EOF
  chmod 0644 "$env_dst"
  chown root:root "$env_dst"

  systemctl daemon-reload
  systemctl enable --now doso-hotspot-watchdog.timer
}

configure_hotspot_profile() {
  local conn="$1"
  local exists=0
  if nmcli -t -f NAME connection show 2>/dev/null | grep -Fxq "$conn"; then
    exists=1
  fi

  if [[ "$exists" -eq 0 ]]; then
    [[ -n "$HOTSPOT_SSID" ]] || fail "Hotspot profile '$conn' does not exist; pass --ssid and --psk to create it."
    [[ -n "$HOTSPOT_PSK" ]] || fail "Hotspot profile '$conn' does not exist; pass --psk (8-63 chars) to create it."
    local create_cidr="${HOTSPOT_CIDR:-192.168.50.1/24}"
    log "Creating 5 GHz WPA2-CCMP hotspot profile '$conn' (ssid=$HOTSPOT_SSID, iface=$HOTSPOT_IFACE, ch=$HOTSPOT_CHANNEL, cidr=$create_cidr) ..."
    run_cmd nmcli connection add \
      type wifi \
      ifname "$HOTSPOT_IFACE" \
      con-name "$conn" \
      autoconnect yes \
      ssid "$HOTSPOT_SSID" \
      802-11-wireless.mode ap \
      802-11-wireless.band a \
      802-11-wireless.channel "$HOTSPOT_CHANNEL" \
      802-11-wireless.powersave 2 \
      802-11-wireless-security.key-mgmt wpa-psk \
      802-11-wireless-security.proto rsn \
      802-11-wireless-security.pairwise ccmp \
      802-11-wireless-security.group ccmp \
      802-11-wireless-security.pmf disable \
      802-11-wireless-security.wps-method 1 \
      802-11-wireless-security.psk "$HOTSPOT_PSK" \
      ipv4.method shared \
      ipv4.addresses "$create_cidr" \
      ipv4.never-default yes \
      ipv4.route-metric 3000 \
      ipv6.method ignore
  else
    log "Normalizing existing hotspot profile '$conn' to 5 GHz ch $HOTSPOT_CHANNEL + WPA2-CCMP + PMF disabled ..."
    local mod_args=(
      connection.interface-name "$HOTSPOT_IFACE"
      connection.autoconnect yes
      802-11-wireless.mode ap
      802-11-wireless.band a
      802-11-wireless.channel "$HOTSPOT_CHANNEL"
      802-11-wireless.powersave 2
      802-11-wireless-security.key-mgmt wpa-psk
      802-11-wireless-security.proto rsn
      802-11-wireless-security.pairwise ccmp
      802-11-wireless-security.group ccmp
      802-11-wireless-security.pmf disable
      802-11-wireless-security.wps-method 1
      ipv4.method shared
      ipv4.never-default yes
      ipv4.route-metric 3000
    )
    [[ -n "$HOTSPOT_SSID" ]] && mod_args+=(802-11-wireless.ssid "$HOTSPOT_SSID")
    [[ -n "$HOTSPOT_PSK" ]] && mod_args+=(802-11-wireless-security.psk "$HOTSPOT_PSK")
    [[ -n "$HOTSPOT_CIDR" ]] && mod_args+=(ipv4.addresses "$HOTSPOT_CIDR")
    run_cmd nmcli connection modify id "$conn" "${mod_args[@]}"
  fi

  log "Activating hotspot '$conn' on $HOTSPOT_IFACE ..."
  run_cmd nmcli connection down id "$conn" || true
  run_cmd nmcli connection up id "$conn"

  local txpower_mbm=$(( TXPOWER_DBM * 100 ))
  if [[ "$DRY_RUN" -eq 0 ]]; then
    sleep 2
    iw dev "$HOTSPOT_IFACE" set txpower fixed "$txpower_mbm" 2>/dev/null || true
  else
    run_cmd iw dev "$HOTSPOT_IFACE" set txpower fixed "$txpower_mbm"
  fi
}

guard_same_ssid_sta_profiles() {
  local conn="$1"
  local remediate="${2:-1}"
  command -v nmcli >/dev/null 2>&1 || return 0

  local ap_ssid="${HOTSPOT_SSID:-}"
  if [[ -z "$ap_ssid" ]]; then
    ap_ssid="$(nmcli -g 802-11-wireless.ssid connection show id "$conn" 2>/dev/null | head -n 1 || true)"
  fi
  [[ -n "$ap_ssid" ]] || return 0
  local ap_ssid_lower
  ap_ssid_lower="$(printf '%s' "$ap_ssid" | tr '[:upper:]' '[:lower:]')"

  local ap_mac_for_profiles=""
  if [[ -r "/sys/class/net/${HOTSPOT_IFACE}/address" ]]; then
    ap_mac_for_profiles="$(tr '[:upper:]' '[:lower:]' < "/sys/class/net/${HOTSPOT_IFACE}/address" 2>/dev/null || true)"
  fi
  local conflicts=0
  while IFS=: read -r prof_name prof_type; do
    [[ "$prof_type" == "802-11-wireless" || "$prof_type" == "wifi" ]] || continue
    [[ "$prof_name" == "$conn" ]] && continue
    local prof_mode prof_method prof_ssid prof_auto prof_bssid
    prof_mode="$(nmcli -g 802-11-wireless.mode connection show id "$prof_name" 2>/dev/null | head -n 1 | tr '[:upper:]' '[:lower:]' || true)"
    prof_method="$(nmcli -g ipv4.method connection show id "$prof_name" 2>/dev/null | head -n 1 | tr '[:upper:]' '[:lower:]' || true)"
    [[ "$prof_mode" == "ap" || "$prof_method" == "shared" ]] && continue
    prof_ssid="$(nmcli -g 802-11-wireless.ssid connection show id "$prof_name" 2>/dev/null | head -n 1 || true)"
    [[ -n "$prof_ssid" ]] || continue
    if [[ "$(printf '%s' "$prof_ssid" | tr '[:upper:]' '[:lower:]')" == "$ap_ssid_lower" ]]; then
      prof_bssid="$(nmcli -g 802-11-wireless.bssid connection show id "$prof_name" 2>/dev/null | head -n 1 | tr '[:upper:]' '[:lower:]' || true)"
      if [[ -n "$prof_bssid" && -n "$ap_mac_for_profiles" && "$prof_bssid" != "$ap_mac_for_profiles" ]]; then
        log "INFO: STA profile '$prof_name' shares SSID '$prof_ssid' but is pinned to external BSSID '$prof_bssid' (AP='$ap_mac_for_profiles'); preserving autoconnect."
        continue
      fi
      prof_auto="$(nmcli -g connection.autoconnect connection show id "$prof_name" 2>/dev/null | head -n 1 | tr '[:upper:]' '[:lower:]' || true)"
      if [[ "$remediate" -eq 1 ]]; then
        warn "STA profile '$prof_name' shares SSID '$prof_ssid' with AP '$conn' — disabling autoconnect to prevent outdoor self-loop (consider --provision-consumer-identity for a unique DOSO-XXXXXX hotspot SSID)."
        run_cmd nmcli connection modify id "$prof_name" connection.autoconnect no
      elif [[ "$prof_auto" != "no" ]]; then
        warn "FAIL: STA profile '$prof_name' (autoconnect=${prof_auto:-yes}) shares SSID '$prof_ssid' with AP '$conn' — causes outdoor self-connect routing loop."
        conflicts=$((conflicts + 1))
      else
        log "INFO: STA profile '$prof_name' shares SSID with AP '$conn' (autoconnect already disabled)."
      fi
    fi
  done < <(nmcli -t -f NAME,TYPE connection show 2>/dev/null || true)

  if [[ "$remediate" -eq 1 && "$DRY_RUN" -eq 0 && -d "/sys/class/net/${HOTSPOT_IFACE}" ]]; then
    local ap_mac ap_ip ap_prefix
    ap_mac="$(tr '[:upper:]' '[:lower:]' < "/sys/class/net/${HOTSPOT_IFACE}/address" 2>/dev/null || true)"
    ap_ip="$(ip -4 -o addr show dev "$HOTSPOT_IFACE" 2>/dev/null | awk '{print $4}' | head -n 1 || true)"
    ap_prefix="${ap_ip%.*}."
    while IFS=: read -r dev_name dev_type dev_state _; do
      [[ "$dev_type" == "wifi" && "$dev_name" != "$HOTSPOT_IFACE" && "$dev_state" == "connected" ]] || continue
      local sta_link sta_bssid sta_ssid sta_ip
      sta_link="$(iw dev "$dev_name" link 2>/dev/null || true)"
      sta_bssid="$(echo "$sta_link" | awk '/Connected to/ {print tolower($3)}' | head -n 1 || true)"
      sta_ssid="$(echo "$sta_link" | awk '/^[[:space:]]*SSID:/ {$1=""; sub(/^[[:space:]]+/, ""); print; exit}' || true)"
      sta_ip="$(ip -4 -o addr show dev "$dev_name" 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n 1 || true)"
      if [[ -n "$ap_mac" && -n "$sta_bssid" && "$ap_mac" == "$sta_bssid" ]]; then
        warn "Disconnecting $dev_name from self-hotspot loop (bssid=${sta_bssid:-none}, ip=${sta_ip:-none})."
        nmcli dev disconnect "$dev_name" 2>/dev/null || true
      elif [[ -z "$sta_bssid" && -n "$ap_ssid" && -n "$sta_ssid" && "$ap_ssid" == "$sta_ssid" && -n "$ap_ip" && -n "$sta_ip" && "${sta_ip#${ap_prefix}}" != "$sta_ip" ]]; then
        warn "Disconnecting $dev_name from self-hotspot loop (ssid=${sta_ssid}, ip=${sta_ip:-none})."
        nmcli dev disconnect "$dev_name" 2>/dev/null || true
      elif [[ -n "$ap_ip" && -n "$sta_ip" && "${sta_ip#${ap_prefix}}" != "$sta_ip" ]]; then
        warn "Subnet overlap on $dev_name (bssid=${sta_bssid:-none} != own AP ${ap_mac:-none}, ip=${sta_ip}); keeping external STA connected."
      fi
    done < <(nmcli -t -f DEVICE,TYPE,STATE,CONNECTION dev status 2>/dev/null || true)
  fi

  if (( conflicts > 0 )); then
    return 1
  fi
  if [[ "$remediate" -eq 0 ]]; then
    log "PASS: No autoconnect STA profile shares SSID '$ap_ssid' with AP '$conn'"
  fi
  return 0
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check-only) CHECK_ONLY=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --conn) HOTSPOT_CONN="${2:?--conn requires a value}"; shift 2 ;;
    --iface) HOTSPOT_IFACE="${2:?--iface requires a value}"; shift 2 ;;
    --probe-iface) PROBE_IFACE="${2:?--probe-iface requires a value}"; shift 2 ;;
    --ssid) HOTSPOT_SSID="${2:?--ssid requires a value}"; shift 2 ;;
    --psk) HOTSPOT_PSK="${2:?--psk requires a value}"; shift 2 ;;
    --provision-consumer-identity) PROVISION_CONSUMER_IDENTITY=1; SYNC_AVAHI=1; shift ;;
    --rotate-psk) ROTATE_PSK=1; shift ;;
    --identity-file) IDENTITY_FILE="${2:?--identity-file requires a value}"; shift 2 ;;
    --qr-out) QR_OUT_FILE="${2:?--qr-out requires a value}"; shift 2 ;;
    --sync-avahi) SYNC_AVAHI=1; shift ;;
    --channel) HOTSPOT_CHANNEL="${2:?--channel requires a value}"; HOTSPOT_CHANNEL_EXPLICIT=1; shift 2 ;;
    --cidr) HOTSPOT_CIDR="${2:?--cidr requires a value}"; shift 2 ;;
    --txpower-dbm) TXPOWER_DBM="${2:?--txpower-dbm requires a value}"; shift 2 ;;
    --kernel-version) KERNEL_BASE_VER="${2:?--kernel-version requires a value}"; shift 2 ;;
    --source-dir) SOURCE_DIR="${2:?--source-dir requires a value}"; shift 2 ;;
    --source-tarball) SOURCE_TARBALL="${2:?--source-tarball requires a value}"; shift 2 ;;
    --source-url) SOURCE_URL="${2:?--source-url requires a value}"; shift 2 ;;
    --skip-driver) SKIP_DRIVER=1; shift ;;
    --force-rebuild-driver) FORCE_REBUILD_DRIVER=1; shift ;;
    --skip-apt) SKIP_APT=1; shift ;;
    --skip-reload) SKIP_RELOAD=1; shift ;;
    --skip-watchdog) SKIP_WATCHDOG=1; shift ;;
    --ota-url) OTA_STATUS_URL="${2:?--ota-url requires a value}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Unknown option: $1 (see --help)" ;;
  esac
done

validate_channel "$HOTSPOT_CHANNEL"
validate_positive_int "--txpower-dbm" "$TXPOWER_DBM" 5 20
validate_ssid_pattern "$HOTSPOT_SSID"

KREL="$(uname -r)"
if [[ -z "$KERNEL_BASE_VER" ]]; then
  KERNEL_BASE_VER="$(printf '%s' "$KREL" | sed -E 's/^([0-9]+\.[0-9]+\.[0-9]+).*/\1/')"
fi
RESOLVED_CONN="$(detect_hotspot_conn)"

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  check_only_audit "$KREL" "$RESOLVED_CONN"
fi

resolve_hotspot_channel

if [[ "$DRY_RUN" -eq 0 && "$EUID" -ne 0 ]]; then
  fail "Please run with sudo: sudo bash $0 $*"
fi

if [[ "$PROVISION_CONSUMER_IDENTITY" -eq 1 ]]; then
  provision_consumer_identity "$RESOLVED_CONN"
  validate_ssid_pattern "$HOTSPOT_SSID"
fi

log "Target kernel=$KREL (upstream=$KERNEL_BASE_VER), iface=$HOTSPOT_IFACE, conn=$RESOLVED_CONN, ch=$HOTSPOT_CHANNEL, txpower=${TXPOWER_DBM}dBm"

if [[ "$SKIP_DRIVER" -eq 0 ]]; then
  build_and_install_driver "$KREL"
else
  log "Skipping brcmutil/brcmfmac driver build (--skip-driver)."
fi

ensure_dnsmasq_base
install_txpower_and_usb_guards
configure_hotspot_profile "$RESOLVED_CONN"
guard_same_ssid_sta_profiles "$RESOLVED_CONN" 1

if [[ "$SKIP_WATCHDOG" -eq 0 ]]; then
  install_hotspot_watchdog "$RESOLVED_CONN"
else
  log "Skipping hotspot beacon watchdog installation (--skip-watchdog)."
fi

if [[ "$SYNC_AVAHI" -eq 1 ]]; then
  ACTIVE_SSID="$HOTSPOT_SSID"
  if [[ -z "$ACTIVE_SSID" && "$DRY_RUN" -eq 0 ]]; then
    ACTIVE_SSID="$(nmcli -g 802-11-wireless.ssid connection show id "$RESOLVED_CONN" 2>/dev/null | head -n 1 || true)"
  fi
  sync_avahi_service "$ACTIVE_SSID"
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  log "Dry run complete."
  exit 0
fi

check_only_audit "$KREL" "$RESOLVED_CONN"
