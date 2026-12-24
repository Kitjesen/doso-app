"""HTTP JSON control daemon (:5060) for BU04-Kit UWB human following on DOSO Thunder."""
from __future__ import annotations

import argparse
import json
import os
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from brainstem_client import BrainstemClient, DryRunBrainstemClient
from follower_controller import VALID_MODES, FollowerConfig, FollowerController
from uwb_reader import UwbReader

VERSION = "0.1.0"


class UwbFollowService:
    """Coordinates 20 Hz UWB follow loop, brainstem lease, and JSON state."""

    def __init__(
        self,
        *,
        reader: UwbReader,
        controller: FollowerController,
        brainstem: Any,
        config_path: str = "uwb_config.json",
        loop_hz: float = 20.0,
    ) -> None:
        self.reader = reader
        self.controller = controller
        self.brainstem = brainstem
        self.config_path = config_path
        self.loop_dt = 1.0 / max(5.0, float(loop_hz))

        self._lock = threading.Lock()
        self._enabled = False
        self._state = "idle"  # idle | following | waiting_signal | preempted | error
        self._last_error: str | None = None
        self._cmd_vx = 0.0
        self._cmd_vyaw = 0.0
        self._robot_ready = False
        self._robot_owner = 0

        self._stop_ev = threading.Event()
        self._thread: threading.Thread | None = None
        self._load_config()

    def _load_config(self) -> None:
        if not self.config_path or not os.path.exists(self.config_path):
            return
        try:
            with open(self.config_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                self.controller.update_config(data)
                if "invert_angle" in data:
                    self.reader.set_invert_angle(bool(data["invert_angle"]))
        except Exception:
            pass

    def _save_config(self) -> None:
        if not self.config_path:
            return
        parent = os.path.dirname(os.path.abspath(self.config_path))
        os.makedirs(parent, exist_ok=True)
        payload = self.controller.config.to_dict()
        payload["invert_angle"] = self.reader.invert_angle
        tmp = f"{self.config_path}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
        os.replace(tmp, self.config_path)

    def start_loop(self) -> None:
        self.reader.start()
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_ev.clear()
        self._thread = threading.Thread(target=self._control_loop, daemon=True, name="uwb-follow-loop")
        self._thread.start()

    def shutdown(self) -> None:
        self.stop_follow(reason="idle")
        self._stop_ev.set()
        if self._thread is not None:
            self._thread.join(timeout=1.5)
            self._thread = None
        self.reader.stop()

    def start_follow(self, mode: str | None = None) -> dict[str, Any]:
        if mode is not None:
            if mode not in VALID_MODES:
                raise ValueError(f"不支持的模式: {mode}")
            self.controller.update_config({"mode": mode})
            self._save_config()

        snap = self.reader.get_snapshot()
        if not snap["uwb_connected"]:
            raise RuntimeError("UWB 模块未连接")

        if self.controller.config.mode != "dry_run":
            try:
                st = self.brainstem.get_control_status()
            except Exception as exc:
                raise RuntimeError(f"无法连接 brainstem (:13145): {exc}") from exc
            if not st.get("ready_for_walk"):
                raise RuntimeError("请先让机器狗站立后再开启跟随")
            acq = self.brainstem.acquire()
            if not acq.get("accepted"):
                raise RuntimeError("当前控制权被遥控器或其他程序占用")

        with self._lock:
            self.controller.reset()
            self._enabled = True
            self._last_error = None
            self._state = "following" if snap["signal_fresh"] else "waiting_signal"
        return self.get_status()

    def stop_follow(self, reason: str = "idle") -> dict[str, Any]:
        with self._lock:
            was_enabled = self._enabled
            self._enabled = False
            self._cmd_vx = 0.0
            self._cmd_vyaw = 0.0
            self.controller.reset()
            self._state = reason
            if reason == "preempted":
                self._last_error = "已被手动/遥控器接管"
            elif reason == "idle":
                self._last_error = None
        if was_enabled and self.controller.config.mode != "dry_run":
            try:
                self.brainstem.walk_checked(0.0, 0.0, 0.0)
            except Exception:
                pass
            try:
                self.brainstem.release()
            except Exception:
                pass
        return self.get_status()

    def calibrate(self, known_dist_m: float | None = None) -> dict[str, Any]:
        self.reader.calibrate(known_dist_m=known_dist_m)
        return self.get_status()

    def update_config(self, updates: dict[str, Any]) -> dict[str, Any]:
        self.controller.update_config(updates)
        if "invert_angle" in updates:
            self.reader.set_invert_angle(bool(updates["invert_angle"]))
        self._save_config()
        return self.get_status()

    def step_once(self, dt_s: float | None = None) -> None:
        dt = self.loop_dt if dt_s is None else dt_s
        snap = self.reader.get_snapshot()

        with self._lock:
            enabled = self._enabled
            mode = self.controller.config.mode

        if not enabled:
            return

        if mode != "dry_run":
            # Check robot readiness quickly via WalkChecked or status.
            vx, vyaw = self.controller.step(
                dt_s=dt,
                enabled=True,
                signal_fresh=bool(snap["signal_fresh"]),
                distance_m=snap["distance_m"],
                angle_deg=snap["angle_deg"],
            )
            try:
                ack = self.brainstem.walk_checked(vx, 0.0, vyaw)
            except Exception as exc:
                with self._lock:
                    self._enabled = False
                    self._cmd_vx = 0.0
                    self._cmd_vyaw = 0.0
                    self._state = "error"
                    self._last_error = f"brainstem 通信中断: {exc}"
                return

            st = ack.get("status") or {}
            if ack.get("preempted"):
                self.stop_follow(reason="preempted")
                return
            if st and not st.get("ready_for_walk", True):
                with self._lock:
                    self._enabled = False
                    self._cmd_vx = 0.0
                    self._cmd_vyaw = 0.0
                    self._state = "idle"
                    self._last_error = "机器狗未处于站立状态，已自动停止"
                try:
                    self.brainstem.release()
                except Exception:
                    pass
                return
            with self._lock:
                self._cmd_vx = vx
                self._cmd_vyaw = vyaw
                self._robot_ready = bool(st.get("ready_for_walk", True)) if st else True
                self._robot_owner = int(st.get("owner", 1)) if st else 1
                self._state = "following" if snap["signal_fresh"] else "waiting_signal"
        else:
            vx, vyaw = self.controller.step(
                dt_s=dt,
                enabled=True,
                signal_fresh=bool(snap["signal_fresh"]),
                distance_m=snap["distance_m"],
                angle_deg=snap["angle_deg"],
            )
            with self._lock:
                self._cmd_vx = vx
                self._cmd_vyaw = vyaw
                self._state = "following" if snap["signal_fresh"] else "waiting_signal"

    def _control_loop(self) -> None:  # pragma: no cover - background loop
        last_t = time.monotonic()
        poll_counter = 0
        while not self._stop_ev.is_set():
            now = time.monotonic()
            dt = now - last_t
            last_t = now
            with self._lock:
                enabled = self._enabled
            if enabled:
                self.step_once(dt)
            else:
                poll_counter += 1
                if poll_counter >= 10:  # ~2 Hz status refresh while idle
                    poll_counter = 0
                    try:
                        st = self.brainstem.get_control_status()
                        with self._lock:
                            self._robot_ready = bool(st.get("ready_for_walk", False))
                            self._robot_owner = int(st.get("owner", 0))
                    except Exception:
                        with self._lock:
                            self._robot_ready = False
            elapsed = time.monotonic() - now
            wait_s = max(0.005, self.loop_dt - elapsed)
            self._stop_ev.wait(wait_s)

    def get_status(self) -> dict[str, Any]:
        snap = self.reader.get_snapshot()
        with self._lock:
            return {
                "ok": True,
                "version": VERSION,
                "available": True,
                "enabled": self._enabled,
                "state": self._state,
                "mode": self.controller.config.mode,
                "uwb_connected": snap["uwb_connected"],
                "signal_fresh": snap["signal_fresh"],
                "signal_age_ms": snap["signal_age_ms"],
                "fps": snap["fps"],
                "tag_a16": snap["tag_a16"],
                "distance_m": snap["distance_m"],
                "angle_deg": snap["angle_deg"],
                "angle_offset_deg": snap["angle_offset_deg"],
                "dist_offset_m": snap["dist_offset_m"],
                "cmd_vx": self._cmd_vx,
                "cmd_vyaw": self._cmd_vyaw,
                "yaw_lock_side": self.controller.locked_side,
                "robot_ready": self._robot_ready,
                "robot_owner": self._robot_owner,
                "config": self.controller.config.to_dict(),
                "last_error": self._last_error or snap["last_error"],
            }


def make_http_handler(service: UwbFollowService):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            return  # Keep stdout clean

        def _send_json(self, code: int, payload: dict[str, Any]) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()
            self.wfile.write(raw)

        def _read_json_body(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length") or "0")
            if length <= 0:
                return {}
            if length > 65536:
                raise ValueError("请求体过大")
            raw = self.rfile.read(length)
            if not raw.strip():
                return {}
            data = json.loads(raw.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("JSON 请求体必须是对象")
            return data

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            path = self.path.split("?", 1)[0]
            if path in ("/status", "/health"):
                self._send_json(200, service.get_status())
                return
            self._send_json(404, {"error": "not_found"})

        def do_POST(self) -> None:
            path = self.path.split("?", 1)[0]
            try:
                body = self._read_json_body()
                if path == "/start":
                    mode = body.get("mode")
                    self._send_json(200, service.start_follow(mode=mode))
                elif path == "/stop":
                    self._send_json(200, service.stop_follow(reason="idle"))
                elif path == "/calibrate":
                    known_dist = body.get("known_dist_m")
                    self._send_json(
                        200,
                        service.calibrate(known_dist_m=float(known_dist) if known_dist is not None else None),
                    )
                elif path == "/config":
                    self._send_json(200, service.update_config(body))
                else:
                    self._send_json(404, {"error": "not_found"})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except RuntimeError as exc:
                self._send_json(409, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

    return Handler


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="DOSO UWB human following daemon (:5060)")
    parser.add_argument("--port", default="/dev/uwb", help="BU04-Kit USB serial port (default: /dev/uwb)")
    parser.add_argument("--baud", type=int, default=115200, help="Serial baudrate (default: 115200)")
    parser.add_argument("--http-host", default="0.0.0.0", help="HTTP bind host")
    parser.add_argument("--http-port", type=int, default=5060, help="HTTP bind port (default: 5060)")
    parser.add_argument("--brainstem", default="127.0.0.1:13145", help="Brainstem gRPC address")
    parser.add_argument("--data-dir", default=".", help="Directory for calibration/config JSON")
    parser.add_argument("--tag-a16", default="", help="Optional BU03 tag short ID whitelist (e.g. 051F)")
    parser.add_argument("--dry-run", action="store_true", help="Do not send WalkChecked to brainstem")
    parser.add_argument("--sim", action="store_true", help="Simulate BU04 UWB frames in memory")
    args = parser.parse_args(argv)

    os.makedirs(args.data_dir, exist_ok=True)
    cal_path = os.path.join(args.data_dir, "uwb_calibration.json")
    cfg_path = os.path.join(args.data_dir, "uwb_config.json")

    allowed_tag = args.tag_a16.strip().upper() or None
    reader = UwbReader(
        port=args.port,
        baudrate=args.baud,
        calibration_path=cal_path,
        allowed_tag_a16=allowed_tag,
        sim_mode=args.sim,
    )
    cfg = FollowerConfig(mode="dry_run" if (args.dry_run or args.sim) else "full")
    controller = FollowerController(cfg)
    brainstem = DryRunBrainstemClient() if (args.dry_run or args.sim) else BrainstemClient(addr=args.brainstem)

    service = UwbFollowService(
        reader=reader,
        controller=controller,
        brainstem=brainstem,
        config_path=cfg_path,
    )
    service.start_loop()

    server = ThreadingHTTPServer((args.http_host, args.http_port), make_http_handler(service))

    def _handle_sig(_signum: int, _frame: Any) -> None:
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, _handle_sig)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_sig)

    print(
        f"[uwb-follow] listening on http://{args.http_host}:{args.http_port} "
        f"(uwb={args.port}, brainstem={args.brainstem}, mode={service.controller.config.mode})",
        flush=True,
    )
    try:
        server.serve_forever()
    finally:
        service.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
