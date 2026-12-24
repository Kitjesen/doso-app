"""BU04-Kit UWB PDOA serial reader with outlier guard, sliding median + EMA filter, and calibration."""
from __future__ import annotations

import json
import math
import os
import select
import statistics
import threading
import time
from collections import deque
from dataclasses import dataclass
from typing import Any

try:
    import serial  # type: ignore
except ImportError:  # pragma: no cover - fallback to POSIX termios on Linux
    serial = None

try:
    import termios  # type: ignore
except ImportError:  # pragma: no cover - not present on Windows
    termios = None


DEFAULT_CALIBRATION = {
    "angle_offset_deg": 0.0,
    "dist_offset_m": 0.0,
    "invert_angle": False,
}

MIN_VALID_D_CM = 0.0
MAX_VALID_D_CM = 1200.0
MAX_STEP_DIST_JUMP_CM = 100.0
MAX_STEP_XY_JUMP_CM = 120.0
REACQUIRE_CONFIRM_FRAMES = 5
REACQUIRE_CLUSTER_TOL_CM = 60.0


@dataclass
class UwbSample:
    timestamp_mono: float
    a16: str
    seq: int
    raw_d_cm: float
    raw_p: float
    raw_x_cm: float
    raw_y_cm: float


def parse_bu04_line(line: str) -> UwbSample | None:
    """Parse one `JSxxxx{"TWR": ...}` or pure JSON line from BU04-Kit USB port."""
    if not line:
        return None
    idx = line.find("{")
    if idx < 0:
        return None
    try:
        payload = json.loads(line[idx:])
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None
    twr = payload.get("TWR")
    if not isinstance(twr, dict):
        return None
    try:
        d_cm = float(twr.get("D", 0.0))
        p_val = float(twr.get("P", 0.0))
        x_cm = float(twr.get("Xcm", 0.0))
        y_cm = float(twr.get("Ycm", 0.0))
        seq = int(twr.get("R", 0))
    except (TypeError, ValueError):
        return None
    if not all(math.isfinite(v) for v in (d_cm, p_val, x_cm, y_cm)):
        return None
    a16 = str(twr.get("a16", "")).strip().upper()
    return UwbSample(
        timestamp_mono=time.monotonic(),
        a16=a16,
        seq=seq,
        raw_d_cm=d_cm,
        raw_p=p_val,
        raw_x_cm=x_cm,
        raw_y_cm=y_cm,
    )


class UwbReader:
    """Thread-safe BU04-Kit USB reader (or simulated reader for dry tests)."""

    def __init__(
        self,
        port: str = "/dev/uwb",
        baudrate: int = 115200,
        calibration_path: str = "uwb_calibration.json",
        signal_timeout_s: float = 0.5,
        median_window: int = 5,
        ema_alpha: float = 0.35,
        allowed_tag_a16: str | None = None,
        sim_mode: bool = False,
    ) -> None:
        self.port = port
        self.baudrate = int(baudrate)
        self.calibration_path = calibration_path
        self.signal_timeout_s = float(signal_timeout_s)
        self.median_window = max(1, int(median_window))
        self.ema_alpha = min(1.0, max(0.05, float(ema_alpha)))
        self.allowed_tag_a16 = allowed_tag_a16.strip().upper() if allowed_tag_a16 else None
        self.sim_mode = bool(sim_mode)

        self._lock = threading.Lock()
        self._stop_ev = threading.Event()
        self._thread: threading.Thread | None = None

        self._uwb_connected = False
        self._last_error: str | None = None

        self._win_x: deque[float] = deque(maxlen=self.median_window)
        self._win_y: deque[float] = deque(maxlen=self.median_window)
        self._win_d: deque[float] = deque(maxlen=self.median_window)
        self._frame_times: deque[float] = deque(maxlen=80)

        self._ema_x_cm: float | None = None
        self._ema_y_cm: float | None = None
        self._ema_d_cm: float | None = None
        self._raw_angle_deg: float = 0.0
        self._raw_dist_m: float = 0.0
        self._last_sample: UwbSample | None = None
        self._pending_outliers: list[UwbSample] = []
        self._rejected_outliers: int = 0
        self._rejected_tags: int = 0

        self._sim_dist_m: float = 1.4
        self._sim_angle_deg: float = 0.0

        cal = dict(DEFAULT_CALIBRATION)
        cal.update(self._load_calibration())
        self.angle_offset_deg: float = float(cal["angle_offset_deg"])
        self.dist_offset_m: float = float(cal["dist_offset_m"])
        self.invert_angle: bool = bool(cal["invert_angle"])

    def _load_calibration(self) -> dict[str, Any]:
        if not self.calibration_path or not os.path.exists(self.calibration_path):
            return {}
        try:
            with open(self.calibration_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def save_calibration(self) -> None:
        if not self.calibration_path:
            return
        parent = os.path.dirname(os.path.abspath(self.calibration_path))
        os.makedirs(parent, exist_ok=True)
        payload = {
            "angle_offset_deg": round(self.angle_offset_deg, 3),
            "dist_offset_m": round(self.dist_offset_m, 4),
            "invert_angle": bool(self.invert_angle),
        }
        tmp = f"{self.calibration_path}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
        os.replace(tmp, self.calibration_path)

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_ev.clear()
        target = self._sim_loop if self.sim_mode else self._serial_loop
        self._thread = threading.Thread(target=target, daemon=True, name="uwb-reader")
        self._thread.start()

    def stop(self) -> None:
        self._stop_ev.set()
        if self._thread is not None:
            self._thread.join(timeout=1.5)
            self._thread = None

    def set_sim_target(self, dist_m: float, angle_deg: float) -> None:
        with self._lock:
            self._sim_dist_m = max(0.2, float(dist_m))
            self._sim_angle_deg = max(-85.0, min(85.0, float(angle_deg)))

    def set_allowed_tag(self, tag_a16: str | None) -> None:
        with self._lock:
            self.allowed_tag_a16 = tag_a16.strip().upper() if tag_a16 else None

    def ingest_line(self, line: str) -> bool:
        sample = parse_bu04_line(line)
        if sample is None:
            return False
        return self.ingest_sample(sample)

    def _reset_filter_to_cluster_locked(self, samples: list[UwbSample]) -> None:
        self._win_x.clear()
        self._win_y.clear()
        self._win_d.clear()
        for item in samples[-self.median_window :]:
            self._win_x.append(item.raw_x_cm)
            self._win_y.append(item.raw_y_cm)
            self._win_d.append(item.raw_d_cm)
        self._ema_x_cm = statistics.median(self._win_x)
        self._ema_y_cm = statistics.median(self._win_y)
        self._ema_d_cm = statistics.median(self._win_d)
        self._pending_outliers.clear()

    def ingest_sample(self, sample: UwbSample) -> bool:
        with self._lock:
            # 1. Tag ID whitelist
            if self.allowed_tag_a16 and sample.a16.upper() != self.allowed_tag_a16:
                self._rejected_tags += 1
                return False

            # 2. Physical distance bounds [0, 12m]
            if not (MIN_VALID_D_CM <= sample.raw_d_cm <= MAX_VALID_D_CM):
                self._rejected_outliers += 1
                return False

            # 3. Single-step jump gate (filter multipath spikes, converge only after 5 consistent frames)
            # If signal has been absent for > 1.5s, treat this as a fresh re-acquisition and reset filter.
            stale_gap = self._last_sample is not None and (sample.timestamp_mono - self._last_sample.timestamp_mono) > 1.5
            if (
                not stale_gap
                and self._ema_x_cm is not None
                and self._ema_y_cm is not None
                and self._ema_d_cm is not None
            ):
                dist_jump_cm = abs(sample.raw_d_cm - self._ema_d_cm)
                xy_jump_cm = math.hypot(sample.raw_x_cm - self._ema_x_cm, sample.raw_y_cm - self._ema_y_cm)
                if dist_jump_cm > MAX_STEP_DIST_JUMP_CM or xy_jump_cm > MAX_STEP_XY_JUMP_CM:
                    if self._pending_outliers:
                        prev = self._pending_outliers[-1]
                        consistent = (
                            abs(sample.raw_d_cm - prev.raw_d_cm) <= REACQUIRE_CLUSTER_TOL_CM
                            and math.hypot(sample.raw_x_cm - prev.raw_x_cm, sample.raw_y_cm - prev.raw_y_cm)
                            <= REACQUIRE_CLUSTER_TOL_CM
                        )
                        if not consistent:
                            self._pending_outliers.clear()
                    self._pending_outliers.append(sample)
                    if len(self._pending_outliers) < REACQUIRE_CONFIRM_FRAMES:
                        self._rejected_outliers += 1
                        return False
                    # 5 consecutive frames confirmed new location -> re-converge filter
                    self._reset_filter_to_cluster_locked(self._pending_outliers)
                else:
                    self._pending_outliers.clear()
                    self._win_x.append(sample.raw_x_cm)
                    self._win_y.append(sample.raw_y_cm)
                    self._win_d.append(sample.raw_d_cm)
                    med_x = statistics.median(self._win_x)
                    med_y = statistics.median(self._win_y)
                    med_d = statistics.median(self._win_d)
                    a = self.ema_alpha
                    self._ema_x_cm = a * med_x + (1.0 - a) * self._ema_x_cm
                    self._ema_y_cm = a * med_y + (1.0 - a) * self._ema_y_cm
                    self._ema_d_cm = a * med_d + (1.0 - a) * self._ema_d_cm
            else:
                self._pending_outliers.clear()
                self._win_x.append(sample.raw_x_cm)
                self._win_y.append(sample.raw_y_cm)
                self._win_d.append(sample.raw_d_cm)
                self._ema_x_cm = statistics.median(self._win_x)
                self._ema_y_cm = statistics.median(self._win_y)
                self._ema_d_cm = statistics.median(self._win_d)

            self._last_sample = sample
            self._frame_times.append(sample.timestamp_mono)

            eff_y = max(1.0, float(self._ema_y_cm))
            self._raw_angle_deg = math.degrees(math.atan2(float(self._ema_x_cm), eff_y))

            d_base_cm = float(self._ema_d_cm)
            if d_base_cm <= 0.0:
                d_base_cm = math.hypot(float(self._ema_x_cm), float(self._ema_y_cm))
            self._raw_dist_m = max(0.0, d_base_cm / 100.0)
            return True

    def _compute_fps_locked(self, now: float) -> float:
        cutoff = now - 2.0
        recent = [t for t in self._frame_times if t >= cutoff]
        if len(recent) < 2:
            return 0.0
        dt = recent[-1] - recent[0]
        if dt <= 1e-4:
            return 0.0
        return round((len(recent) - 1) / dt, 1)

    def get_snapshot(self) -> dict[str, Any]:
        now = time.monotonic()
        with self._lock:
            last = self._last_sample
            age_s = (now - last.timestamp_mono) if last is not None else 9999.0
            fresh = last is not None and age_s <= self.signal_timeout_s

            signed_raw_angle = -self._raw_angle_deg if self.invert_angle else self._raw_angle_deg
            angle_deg = signed_raw_angle - self.angle_offset_deg
            distance_m = max(0.0, self._raw_dist_m + self.dist_offset_m)

            return {
                "uwb_connected": self._uwb_connected or self.sim_mode,
                "signal_fresh": fresh,
                "signal_age_ms": int(round(age_s * 1000.0)) if last is not None else None,
                "fps": self._compute_fps_locked(now),
                "tag_a16": last.a16 if last is not None else None,
                "allowed_tag_a16": self.allowed_tag_a16,
                "distance_m": round(distance_m, 3) if last is not None else None,
                "angle_deg": round(angle_deg, 1) if last is not None else None,
                "raw_distance_m": round(self._raw_dist_m, 3) if last is not None else None,
                "raw_angle_deg": round(signed_raw_angle, 1) if last is not None else None,
                "angle_offset_deg": round(self.angle_offset_deg, 2),
                "dist_offset_m": round(self.dist_offset_m, 3),
                "invert_angle": bool(self.invert_angle),
                "rejected_outliers": self._rejected_outliers,
                "rejected_tags": self._rejected_tags,
                "last_error": self._last_error,
            }

    def set_invert_angle(self, invert: bool) -> None:
        with self._lock:
            self.invert_angle = bool(invert)
        self.save_calibration()

    def calibrate(self, known_dist_m: float | None = None) -> dict[str, Any]:
        snap = self.get_snapshot()
        if not snap["signal_fresh"] or snap["raw_angle_deg"] is None:
            raise RuntimeError("没有收到有效 UWB 信号，请确认标签已通电并放在正前方")
        with self._lock:
            signed_raw = -self._raw_angle_deg if self.invert_angle else self._raw_angle_deg
            self.angle_offset_deg = float(signed_raw)
            if known_dist_m is not None and float(known_dist_m) > 0.0:
                self.dist_offset_m = float(known_dist_m) - float(self._raw_dist_m)
        self.save_calibration()
        return self.get_snapshot()

    def _sim_loop(self) -> None:  # pragma: no cover - integration helper
        seq = 0
        while not self._stop_ev.is_set():
            with self._lock:
                d_cm = self._sim_dist_m * 100.0
                rad = math.radians(self._sim_angle_deg)
                x_cm = d_cm * math.sin(rad)
                y_cm = d_cm * math.cos(rad)
            seq += 1
            self.ingest_sample(
                UwbSample(
                    timestamp_mono=time.monotonic(),
                    a16=self.allowed_tag_a16 or "051F",
                    seq=seq,
                    raw_d_cm=d_cm,
                    raw_p=self._sim_angle_deg * 2.0,
                    raw_x_cm=x_cm,
                    raw_y_cm=y_cm,
                )
            )
            self._stop_ev.wait(0.025)

    def _process_chunk(self, buf: bytes, chunk: bytes) -> bytes:
        buf += chunk
        while b"\n" in buf:
            raw_line, buf = buf.split(b"\n", 1)
            text = raw_line.decode("utf-8", errors="ignore").strip()
            if text:
                self.ingest_line(text)
        if len(buf) > 8192:
            buf = buf[-2048:]
        return buf

    def _read_posix_termios(self) -> None:  # pragma: no cover - Linux hardware fallback
        fd = -1
        buf = b""
        try:
            fd = os.open(self.port, os.O_RDONLY | os.O_NOCTTY | os.O_NONBLOCK)
            attrs = termios.tcgetattr(fd)
            attrs[0] = 0
            attrs[1] = 0
            attrs[2] = (attrs[2] & ~termios.PARENB & ~termios.CSTOPB & ~termios.CSIZE) | termios.CS8 | termios.CREAD | termios.CLOCAL
            attrs[3] = 0
            baud = getattr(termios, f"B{self.baudrate}", termios.B115200)
            attrs[4] = baud
            attrs[5] = baud
            termios.tcsetattr(fd, termios.TCSANOW, attrs)
            with self._lock:
                self._uwb_connected = True
                self._last_error = None
            last_data_t = time.monotonic()
            while not self._stop_ev.is_set():
                rlist, _, _ = select.select([fd], [], [], 0.2)
                if not rlist:
                    if time.monotonic() - last_data_t > 5.0 and not os.path.exists(self.port):
                        raise OSError(f"{self.port} disconnected")
                    continue
                chunk = os.read(fd, 512)
                if not chunk:
                    raise OSError(f"{self.port} EOF")
                last_data_t = time.monotonic()
                buf = self._process_chunk(buf, chunk)
        finally:
            if fd >= 0:
                try:
                    os.close(fd)
                except Exception:
                    pass

    def _serial_loop(self) -> None:  # pragma: no cover - hardware loop
        while not self._stop_ev.is_set():
            if serial is None:
                if termios is None:
                    with self._lock:
                        self._uwb_connected = False
                        self._last_error = "pyserial 与 termios 均不可用"
                    return
                try:
                    self._read_posix_termios()
                except Exception as exc:
                    with self._lock:
                        self._uwb_connected = False
                        self._last_error = f"串口未就绪 ({self.port}): {exc}"
                    self._stop_ev.wait(1.0)
                continue

            ser = None
            try:
                ser = serial.Serial(self.port, self.baudrate, timeout=0.2)
                with self._lock:
                    self._uwb_connected = True
                    self._last_error = None
                buf = b""
                while not self._stop_ev.is_set():
                    chunk = ser.read(ser.in_waiting or 128)
                    if chunk:
                        buf = self._process_chunk(buf, chunk)
            except Exception as exc:
                with self._lock:
                    self._uwb_connected = False
                    self._last_error = f"串口未就绪 ({self.port}): {exc}"
                self._stop_ev.wait(1.0)
            finally:
                if ser is not None:
                    try:
                        ser.close()
                    except Exception:
                        pass
