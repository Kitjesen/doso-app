#!/usr/bin/env bash
set -euo pipefail

# Generic installer for DOSO UWB Human Following service on RK3588 / RDK S100P robots.
# Safe: udev triggers the service only when /dev/uwb is present; never enables motors.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROBOT_SRC="$(cd "${SCRIPT_DIR}/.." && pwd)"
INSTALL_DIR="/opt/doso-uwb-follow"
DATA_DIR="${INSTALL_DIR}/data"
TAG_A16="${1:-}"

pick_python() {
  for cand in \
    /opt/doso/components/voice/venv/bin/python \
    /opt/doso-voice/.venv/bin/python \
    /opt/askme/.venv/bin/python \
    /usr/bin/python3; do
    if [ -x "$cand" ] && "$cand" -c "import grpc" >/dev/null 2>&1; then
      echo "$cand"
      return 0
    fi
  done
  return 1
}

PY_BIN="$(pick_python || true)"
if [ -z "$PY_BIN" ]; then
  echo "ERROR: No python interpreter with grpcio found." >&2
  exit 1
fi
echo "[install] using python: ${PY_BIN}"

mkdir -p "${INSTALL_DIR}" "${DATA_DIR}"
install -m 0644 "${ROBOT_SRC}/uwb_reader.py" "${INSTALL_DIR}/"
install -m 0644 "${ROBOT_SRC}/follower_controller.py" "${INSTALL_DIR}/"
install -m 0644 "${ROBOT_SRC}/brainstem_client.py" "${INSTALL_DIR}/"
install -m 0644 "${ROBOT_SRC}/uwb_follow_server.py" "${INSTALL_DIR}/"
sed -i 's/\r$//' "${INSTALL_DIR}"/*.py

install -m 0644 "${SCRIPT_DIR}/99-doso-uwb.rules" /etc/udev/rules.d/99-doso-uwb.rules
sed -i 's/\r$//' /etc/udev/rules.d/99-doso-uwb.rules

EXTRA_ARGS=""
if [ -n "${TAG_A16}" ]; then
  EXTRA_ARGS=" --tag-a16 ${TAG_A16}"
fi

cat >/etc/systemd/system/doso-uwb-follow.service <<EOF
[Unit]
Description=DOSO Thunder UWB Human Following Service
After=network.target doso-brainstem.service dev-uwb.device
Wants=doso-brainstem.service
BindsTo=dev-uwb.device
ConditionPathExists=/dev/uwb

[Service]
Type=simple
User=root
WorkingDirectory=${INSTALL_DIR}
ExecStart=${PY_BIN} ${INSTALL_DIR}/uwb_follow_server.py --port /dev/uwb --http-port 5060 --brainstem 127.0.0.1:13145 --data-dir ${DATA_DIR}${EXTRA_ARGS}
Restart=on-failure
RestartSec=2
EOF

"${PY_BIN}" -m py_compile "${INSTALL_DIR}"/*.py
systemctl disable doso-uwb-follow.service 2>/dev/null || true
systemctl daemon-reload
udevadm control --reload-rules
udevadm trigger --subsystem-match=tty

if [ -e /dev/uwb ]; then
  sleep 1.5
  echo "[install] /dev/uwb present; service state: $(systemctl is-active doso-uwb-follow.service || true)"
  curl -s -m 3 http://127.0.0.1:5060/status || true
  echo ""
else
  systemctl stop doso-uwb-follow.service 2>/dev/null || true
  echo "[install] /dev/uwb not found; configured on-demand standby (service inactive until BU04-Kit is plugged in)."
fi
