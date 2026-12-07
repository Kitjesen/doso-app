#!/usr/bin/env bash
# DOSO Robot Dog (RDK S100 + Orbbec Gemini 335 + BCM43569) Standard Provisioning
# Safely configures 5 GHz AP, Brainstem /28 whitelist, USB/Wi-Fi power stability,
# OrbbecSDK MJPG + laser power tuning, CPU core isolation, and go2rtc WebRTC.
# NEVER enables motors or issues motion RPCs.

set -euo pipefail

PROFILE="30fps"
HOTSPOT_CONN=""
HOTSPOT_IFACE="wlan1"
PROBE_IFACE="wlan0"
HOTSPOT_CHANNEL="auto"
HOTSPOT_CIDR="192.168.50.1/28"
LINGTU_SRC="/home/sunrise/lingtu-src"
EXTRA_LAN_IP=""
VERIFY_SECONDS=30

usage() {
  cat << 'EOF'
Usage: sudo bash provision-robot-dog.sh [options]

Options:
  --profile 30fps|15fps   Camera & WebRTC preset (default: 30fps)
                            30fps: 848x480@30 (16:9) MJPG + 1200 kbps zero-buffer H.264
                            15fps: 640x480@15 (4:3)  MJPG + 800 kbps low-power H.264
  --hotspot-conn NAME     NetworkManager hotspot profile (default: auto-detect DOSO-Hotspot or dog-hotspot)
  --channel CH            5 GHz non-DFS channel or auto (default: auto; avoids wlan0 149-161 interference via ch 165)
  --extra-lan-ip IP       Optional extra LAN IP (e.g. wlan0 192.168.66.64) for go2rtc & whitelist
  --lingtu-src DIR        Path to lingtu-src checkout (default: /home/sunrise/lingtu-src)
  --verify-seconds N      Post-deploy stability check duration (default: 30)
  -h, --help              Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="$2"; shift 2 ;;
    --hotspot-conn) HOTSPOT_CONN="$2"; shift 2 ;;
    --channel) HOTSPOT_CHANNEL="$2"; shift 2 ;;
    --extra-lan-ip) EXTRA_LAN_IP="$2"; shift 2 ;;
    --lingtu-src) LINGTU_SRC="$2"; shift 2 ;;
    --verify-seconds) VERIFY_SECONDS="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 2 ;;
  esac
done

case "$HOTSPOT_CHANNEL" in
  auto|36|40|44|48|149|153|157|161|165) ;;
  *) echo "ERROR: Unsupported --channel '$HOTSPOT_CHANNEL'. Use auto or a non-DFS 5 GHz channel (36,40,44,48,149,153,157,161,165)." >&2; exit 2 ;;
esac

resolve_hotspot_channel() {
  if [[ "$HOTSPOT_CHANNEL" != "auto" ]]; then
    return 0
  fi
  local probe_freq=""
  if command -v iw >/dev/null 2>&1 && [[ -n "$PROBE_IFACE" ]]; then
    probe_freq="$(iw dev "$PROBE_IFACE" link 2>/dev/null | awk '/freq:/ {split($2, a, "."); print a[1]; exit}' || true)"
  fi
  if [[ "$probe_freq" =~ ^[0-9]+$ ]] && (( probe_freq >= 5735 && probe_freq <= 5815 )); then
    HOTSPOT_CHANNEL="165"
    echo "  -> Auto-selected 5 GHz channel 165 (5825 MHz) to avoid co-channel interference with ${PROBE_IFACE} (${probe_freq} MHz)."
  else
    HOTSPOT_CHANNEL="149"
    echo "  -> Auto-selected default 5 GHz non-DFS channel 149 (5745 MHz)."
  fi
}

if [[ "$EUID" -ne 0 ]]; then
  echo "ERROR: Please run with sudo: sudo bash $0 $*" >&2
  exit 1
fi

if [[ "$PROFILE" != "15fps" && "$PROFILE" != "30fps" ]]; then
  echo "ERROR: --profile must be 15fps or 30fps (got: $PROFILE)" >&2
  exit 2
fi

if [[ -z "$HOTSPOT_CONN" ]]; then
  EXISTING_CONNS="$(nmcli -t -f NAME connection show 2>/dev/null || true)"
  if grep -Fxq "DOSO-Hotspot" <<< "$EXISTING_CONNS"; then
    HOTSPOT_CONN="DOSO-Hotspot"
  else
    HOTSPOT_CONN="dog-hotspot"
  fi
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_DIR="/root/doso-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
echo "[1/7] Backing up existing robot configs to $BACKUP_DIR ..."

for f in \
  /etc/lingtu/camera.env \
  /etc/go2rtc/go2rtc.yaml \
  /etc/brainstem/brainstem.env \
  /opt/lingtu/current/bin/orbbec_capture \
  /opt/lingtu/current/bin/lingtu_camera_go2rtc_mpegts.py \
  "$LINGTU_SRC/src/drivers/real/camera/impl/orbbec/camera.cpp" \
  "/etc/NetworkManager/system-connections/${HOTSPOT_CONN}.nmconnection"; do
  if [[ -e "$f" ]]; then
    cp -a "$f" "$BACKUP_DIR/"
  fi
done

install_lf() {
  local src="$1" dst="$2" mode="$3"
  mkdir -p "$(dirname "$dst")"
  tr -d '\r' < "$src" > "$dst"
  chmod "$mode" "$dst"
}

resolve_hotspot_channel
echo "[2/7] Configuring 5 GHz hotspot ($HOTSPOT_CONN on $HOTSPOT_IFACE ch $HOTSPOT_CHANNEL $HOTSPOT_CIDR), DHCP, & usb0 route guard ..."
if lsusb -d 0a5c:0bdc >/dev/null 2>&1 && [[ -f "$SCRIPT_DIR/fix-bcm43569-hotspot.sh" ]]; then
  KREL="$(uname -r)"
  if [[ "$(modinfo -k "$KREL" -n brcmfmac 2>/dev/null || true)" != *"/updates/brcmfmac.ko" ]] \
    || [[ "$(modinfo -k "$KREL" -n brcmutil 2>/dev/null || true)" != *"/updates/brcmutil.ko" ]]; then
    echo "  -> Detected BCM43569 (0a5c:0bdc) on stock kernel brcmfmac; installing signed paired updates/ modules ..."
    bash "$SCRIPT_DIR/fix-bcm43569-hotspot.sh" \
      --conn "$HOTSPOT_CONN" \
      --iface "$HOTSPOT_IFACE" \
      --channel "$HOTSPOT_CHANNEL" \
      --cidr "$HOTSPOT_CIDR"
  fi
fi
if ! command -v dnsmasq >/dev/null 2>&1; then
  echo "  -> Installing dnsmasq-base so NetworkManager ipv4.method=shared can serve DHCP ..."
  DEBIAN_FRONTEND=noninteractive apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends dnsmasq-base
fi
if nmcli -t -f NAME connection show | grep -Fxq "$HOTSPOT_CONN"; then
  nmcli connection modify id "$HOTSPOT_CONN" \
    802-11-wireless.band a \
    802-11-wireless.channel "$HOTSPOT_CHANNEL" \
    802-11-wireless.powersave 2 \
    802-11-wireless-security.proto rsn \
    802-11-wireless-security.pairwise ccmp \
    802-11-wireless-security.group ccmp \
    802-11-wireless-security.pmf disable \
    802-11-wireless-security.wps-method 1 \
    ipv4.method shared \
    ipv4.addresses "$HOTSPOT_CIDR" \
    ipv4.never-default yes \
    ipv4.route-metric 3000
fi
if nmcli -t -f NAME connection show | grep -Fxq "Wired connection 1"; then
  nmcli connection modify "Wired connection 1" ipv4.route-metric 2000 ipv4.never-default yes || true
fi

echo "[3/7] Updating Brainstem /28 subnet whitelist in /etc/brainstem/brainstem.env ..."
if [[ -f /etc/brainstem/brainstem.env ]]; then
  SUBNET_IPS="192.168.50.2,192.168.50.3,192.168.50.4,192.168.50.5,192.168.50.6,192.168.50.7,192.168.50.8,192.168.50.9,192.168.50.10,192.168.50.11,192.168.50.12,192.168.50.13,192.168.50.14"
  if [[ -n "$EXTRA_LAN_IP" ]]; then
    ALLOWED_LIST="${EXTRA_LAN_IP},${SUBNET_IPS}"
  else
    ALLOWED_LIST="$SUBNET_IPS"
  fi
  sed -i \
    -e "s|^THUNDER_GRPC_ALLOWED_IPS=.*|THUNDER_GRPC_ALLOWED_IPS=${ALLOWED_LIST}|" \
    -e "s|^THUNDER_LINGTU_ALLOWED_IPS=.*|THUNDER_LINGTU_ALLOWED_IPS=${ALLOWED_LIST}|" \
    /etc/brainstem/brainstem.env
fi

echo "[4/7] Installing USB power, sysctl WebRTC buffer, anti-self-loop guard, wlan1 18 dBm TX power, and hotspot beacon watchdog ..."
install_lf "$SCRIPT_DIR/configs/99-doso-usb-no-autosuspend.rules" /etc/udev/rules.d/99-doso-usb-no-autosuspend.rules 0644
install_lf "$SCRIPT_DIR/configs/99-doso-webrtc.conf" /etc/sysctl.d/99-doso-webrtc.conf 0644
install_lf "$SCRIPT_DIR/configs/99-doso-wlan1-txpower" /etc/NetworkManager/dispatcher.d/99-doso-wlan1-txpower 0755
install_lf "$SCRIPT_DIR/configs/99-doso-prevent-self-loop" /etc/NetworkManager/dispatcher.d/99-doso-prevent-self-loop 0755
install_lf "$SCRIPT_DIR/configs/doso-usb-stability.service" /etc/systemd/system/doso-usb-stability.service 0644
install_lf "$SCRIPT_DIR/configs/doso-hotspot-watchdog.sh" /usr/local/sbin/doso-hotspot-watchdog.sh 0755
install_lf "$SCRIPT_DIR/configs/doso-hotspot-watchdog.service" /etc/systemd/system/doso-hotspot-watchdog.service 0644
install_lf "$SCRIPT_DIR/configs/doso-hotspot-watchdog.timer" /etc/systemd/system/doso-hotspot-watchdog.timer 0644
mkdir -p /etc/doso
cat > /etc/doso/hotspot-watchdog.env << EOF
HOTSPOT_CONN="${HOTSPOT_CONN}"
HOTSPOT_IFACE="${HOTSPOT_IFACE}"
PROBE_IFACE="wlan0"
TXPOWER_DBM="18"
EOF
chmod 0644 /etc/doso/hotspot-watchdog.env
chown root:root /etc/NetworkManager/dispatcher.d/99-doso-wlan1-txpower /etc/NetworkManager/dispatcher.d/99-doso-prevent-self-loop /usr/local/sbin/doso-hotspot-watchdog.sh /etc/doso/hotspot-watchdog.env

# Disable autoconnect on unpinned or self-BSSID STA Wi-Fi profiles sharing the robot's AP hotspot SSID.
AP_SSID="$(nmcli -g 802-11-wireless.ssid connection show id "$HOTSPOT_CONN" 2>/dev/null | head -n 1 || true)"
AP_IFACE_NAME="$(nmcli -g connection.interface-name connection show id "$HOTSPOT_CONN" 2>/dev/null | head -n 1 || true)"
AP_IFACE_NAME="${AP_IFACE_NAME:-wlan1}"
AP_MAC_LC=""
if [[ -r "/sys/class/net/${AP_IFACE_NAME}/address" ]]; then
  AP_MAC_LC="$(tr '[:upper:]' '[:lower:]' < "/sys/class/net/${AP_IFACE_NAME}/address" 2>/dev/null || true)"
fi
if [[ -n "$AP_SSID" ]]; then
  AP_SSID_LC="$(printf '%s' "$AP_SSID" | tr '[:upper:]' '[:lower:]')"
  while IFS=: read -r P_NAME P_TYPE; do
    [[ "$P_TYPE" == "802-11-wireless" || "$P_TYPE" == "wifi" ]] || continue
    [[ "$P_NAME" == "$HOTSPOT_CONN" ]] && continue
    P_MODE="$(nmcli -g 802-11-wireless.mode connection show id "$P_NAME" 2>/dev/null | head -n 1 | tr '[:upper:]' '[:lower:]' || true)"
    P_METHOD="$(nmcli -g ipv4.method connection show id "$P_NAME" 2>/dev/null | head -n 1 | tr '[:upper:]' '[:lower:]' || true)"
    [[ "$P_MODE" == "ap" || "$P_METHOD" == "shared" ]] && continue
    P_SSID="$(nmcli -g 802-11-wireless.ssid connection show id "$P_NAME" 2>/dev/null | head -n 1 || true)"
    if [[ -n "$P_SSID" && "$(printf '%s' "$P_SSID" | tr '[:upper:]' '[:lower:]')" == "$AP_SSID_LC" ]]; then
      P_BSSID="$(nmcli -g 802-11-wireless.bssid connection show id "$P_NAME" 2>/dev/null | head -n 1 | tr '[:upper:]' '[:lower:]' || true)"
      if [[ -n "$P_BSSID" && -n "$AP_MAC_LC" && "$P_BSSID" != "$AP_MAC_LC" ]]; then
        echo "  -> Keeping external STA profile '$P_NAME' autoconnect (pinned BSSID '$P_BSSID' != AP '$AP_MAC_LC')."
        continue
      fi
      echo "  -> Disabling autoconnect on same-SSID STA profile '$P_NAME' (matches AP '$AP_SSID') ..."
      nmcli connection modify id "$P_NAME" connection.autoconnect no || true
    fi
  done < <(nmcli -t -f NAME,TYPE connection show 2>/dev/null || true)
fi

udevadm control --reload-rules
sysctl --system >/dev/null
systemctl daemon-reload
systemctl enable NetworkManager-dispatcher.service 2>/dev/null || true
systemctl enable --now doso-usb-stability.service
systemctl enable --now doso-hotspot-watchdog.timer

echo "[5/7] Building OrbbecSDK native capture (MJPG + laser power control) ..."
if [[ -d "$LINGTU_SRC" ]]; then
  install_lf "$SCRIPT_DIR/orbbec/camera.cpp" "$LINGTU_SRC/src/drivers/real/camera/impl/orbbec/camera.cpp" 0644
  chown sunrise:sunrise "$LINGTU_SRC/src/drivers/real/camera/impl/orbbec/camera.cpp" 2>/dev/null || true
  su - sunrise -c "cd '$LINGTU_SRC' && bash scripts/build/build_orbbec_native.sh"
  systemctl stop lt-camera.service || true
  cp -f "$LINGTU_SRC/build/orbbec_native/orbbec_capture" /opt/lingtu/current/bin/orbbec_capture
  chmod 0755 /opt/lingtu/current/bin/orbbec_capture
else
  echo "WARNING: $LINGTU_SRC not found; skipping orbbec_capture rebuild." >&2
fi

mkdir -p /opt/lingtu/current/Log
chown sunrise:sunrise /opt/lingtu/current/Log 2>/dev/null || true

echo "[6/7] Installing camera ($PROFILE), go2rtc, and CPU core isolation configs ..."
if [[ "$PROFILE" == "30fps" ]]; then
  VIDEO_FPS="30"
  VIDEO_BITRATE="1200"
  install_lf "$SCRIPT_DIR/configs/camera.env.30fps" /etc/lingtu/camera.env 0644
else
  VIDEO_FPS="15"
  VIDEO_BITRATE="800"
  install_lf "$SCRIPT_DIR/configs/camera.env.15fps" /etc/lingtu/camera.env 0644
fi

install_lf "$SCRIPT_DIR/configs/lingtu_camera_go2rtc_mpegts.py" /opt/lingtu/current/bin/lingtu_camera_go2rtc_mpegts.py 0755
install_lf "$SCRIPT_DIR/configs/lt-camera-zz-doso-stability.conf" /etc/systemd/system/lt-camera.service.d/zz-doso-stability.conf 0644
install_lf "$SCRIPT_DIR/configs/go2rtc-zz-doso-cpu.conf" /etc/systemd/system/go2rtc.service.d/zz-doso-cpu.conf 0644
sed -i \
  -e "s|^Environment=LINGTU_VIDEO_FPS=.*|Environment=LINGTU_VIDEO_FPS=${VIDEO_FPS}|" \
  -e "s|^Environment=LINGTU_VIDEO_BITRATE_KBPS=.*|Environment=LINGTU_VIDEO_BITRATE_KBPS=${VIDEO_BITRATE}|" \
  /etc/systemd/system/go2rtc.service.d/zz-doso-cpu.conf

install_lf "$SCRIPT_DIR/configs/go2rtc.yaml.template" /etc/go2rtc/go2rtc.yaml 0644
if [[ -n "$EXTRA_LAN_IP" ]]; then
  sed -i "/192\.168\.50\.1:8555/a\\    - \"${EXTRA_LAN_IP}:8555\"" /etc/go2rtc/go2rtc.yaml
fi

systemctl daemon-reload
systemctl reset-failed lt-camera.service 2>/dev/null || true
systemctl restart lt-camera.service
systemctl restart go2rtc.service

echo "[7/7] Verifying USB devnum & camera frame output for ${VERIFY_SECONDS}s ..."
DEV_BEFORE="$(cat /sys/bus/usb/devices/2-2.2/devnum 2>/dev/null || echo unknown)"
sleep "$VERIFY_SECONDS"
DEV_AFTER="$(cat /sys/bus/usb/devices/2-2.2/devnum 2>/dev/null || echo unknown)"
NRESTARTS="$(systemctl show lt-camera.service -p NRestarts --value)"
STATUS_JSON="$(cat /dev/shm/lingtu/camera_status.json 2>/dev/null || echo '{}')"

echo "=== PROVISIONING SUMMARY ==="
echo "Profile       : $PROFILE (${VIDEO_FPS}fps / ${VIDEO_BITRATE}kbps)"
echo "USB devnum    : $DEV_BEFORE -> $DEV_AFTER"
echo "NRestarts     : $NRESTARTS"
echo "wlan1 txpower : $(iw dev "$HOTSPOT_IFACE" info 2>/dev/null | awk '/txpower/ {print $2, $3}')"
echo "Camera status : $STATUS_JSON"
echo "Backup dir    : $BACKUP_DIR"

if [[ "$NRESTARTS" != "0" || "$DEV_BEFORE" != "$DEV_AFTER" ]]; then
  echo "ERROR: Camera restarted or USB re-enumerated during verification!" >&2
  exit 1
fi
echo "SUCCESS: Robot dog standardized provisioning verified."
