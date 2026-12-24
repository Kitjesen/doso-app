"""Safe PD + ramp-limited velocity controller with PDOA phase-wrap sign-flip guard."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any


VALID_MODES = ("dry_run", "yaw_only", "full")


@dataclass
class FollowerConfig:
    mode: str = "full"
    target_dist_m: float = 1.10
    stop_dist_m: float = 0.90
    angle_deadband_deg: float = 6.0
    align_pause_deg: float = 45.0
    max_vx: float = 0.80
    max_vyaw: float = 1.05
    kp_vx: float = 0.55
    kp_vyaw: float = 0.030
    max_accel_vx: float = 0.40
    max_decel_vx: float = 0.65
    max_accel_vyaw: float = 1.80
    invert_yaw: bool = False

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _ramp(current: float, target: float, max_up_step: float, max_down_step: float) -> float:
    diff = target - current
    accelerating = abs(target) > abs(current) and (target * current >= 0.0)
    limit = max_up_step if accelerating else max_down_step
    if diff > limit:
        return current + limit
    if diff < -limit:
        return current - limit
    return target


class FollowerController:
    """Computes ramped (vx, vyaw) commands from filtered (distance_m, angle_deg)."""

    def __init__(self, config: FollowerConfig | None = None) -> None:
        self.config = config or FollowerConfig()
        self.cur_vx = 0.0
        self.cur_vyaw = 0.0
        self._last_large_side: int = 0
        self._locked_side: int = 0
        self._lock_elapsed_s: float = 0.0
        self._center_confirm_s: float = 0.0

    @property
    def locked_side(self) -> int:
        return self._locked_side

    def _reset_yaw_guard(self) -> None:
        self._last_large_side = 0
        self._locked_side = 0
        self._lock_elapsed_s = 0.0
        self._center_confirm_s = 0.0

    def reset(self) -> None:
        self.cur_vx = 0.0
        self.cur_vyaw = 0.0
        self._reset_yaw_guard()

    def update_config(self, updates: dict[str, Any]) -> FollowerConfig:
        c = self.config
        if "mode" in updates and updates["mode"] in VALID_MODES:
            c.mode = str(updates["mode"])
        if "target_dist_m" in updates:
            c.target_dist_m = min(3.0, max(0.6, float(updates["target_dist_m"])))
        if "stop_dist_m" in updates:
            c.stop_dist_m = min(c.target_dist_m - 0.1, max(0.4, float(updates["stop_dist_m"])))
        if "angle_deadband_deg" in updates:
            c.angle_deadband_deg = min(25.0, max(2.0, float(updates["angle_deadband_deg"])))
        if "max_vx" in updates:
            c.max_vx = min(1.2, max(0.1, float(updates["max_vx"])))
        if "max_vyaw" in updates:
            c.max_vyaw = min(1.5, max(0.2, float(updates["max_vyaw"])))
        if "kp_vx" in updates:
            c.kp_vx = min(1.5, max(0.1, float(updates["kp_vx"])))
        if "kp_vyaw" in updates:
            c.kp_vyaw = min(0.08, max(0.005, float(updates["kp_vyaw"])))
        if "max_accel_vx" in updates:
            c.max_accel_vx = min(1.5, max(0.1, float(updates["max_accel_vx"])))
        if "max_decel_vx" in updates:
            c.max_decel_vx = min(2.0, max(0.2, float(updates["max_decel_vx"])))
        if "max_accel_vyaw" in updates:
            c.max_accel_vyaw = min(3.0, max(0.2, float(updates["max_accel_vyaw"])))
        if "invert_yaw" in updates:
            c.invert_yaw = bool(updates["invert_yaw"])
        return c

    def _update_yaw_guard(self, dt: float, angle_deg: float) -> int:
        if self._locked_side == 0:
            if abs(angle_deg) <= 22.0:
                self._last_large_side = 0
            elif self._last_large_side == -1 and angle_deg >= 30.0:
                # Phase wrap jump from far-left directly to far-right -> lock left turn.
                self._locked_side = -1
                self._lock_elapsed_s = 0.0
                self._center_confirm_s = 0.0
            elif self._last_large_side == 1 and angle_deg <= -30.0:
                # Phase wrap jump from far-right directly to far-left -> lock right turn.
                self._locked_side = 1
                self._lock_elapsed_s = 0.0
                self._center_confirm_s = 0.0
            elif angle_deg <= -35.0:
                self._last_large_side = -1
            elif angle_deg >= 35.0:
                self._last_large_side = 1
            return self._locked_side

        # Currently locked against phase wrap flip
        self._lock_elapsed_s += dt
        if self._locked_side == -1 and -55.0 <= angle_deg <= -5.0:
            self._locked_side = 0
            self._lock_elapsed_s = 0.0
            self._center_confirm_s = 0.0
            return 0
        if self._locked_side == 1 and 5.0 <= angle_deg <= 55.0:
            self._locked_side = 0
            self._lock_elapsed_s = 0.0
            self._center_confirm_s = 0.0
            return 0

        if abs(angle_deg) <= 22.0:
            self._center_confirm_s += dt
            if self._center_confirm_s >= 0.15:
                self._reset_yaw_guard()
                return 0
        else:
            self._center_confirm_s = 0.0

        if self._lock_elapsed_s >= 3.0:
            self._reset_yaw_guard()
            return 0

        return self._locked_side

    def compute_target(
        self,
        *,
        signal_fresh: bool,
        distance_m: float | None,
        angle_deg: float | None,
    ) -> tuple[float, float]:
        if not signal_fresh or distance_m is None or angle_deg is None:
            return 0.0, 0.0

        c = self.config
        abs_ang = abs(angle_deg)
        if abs_ang <= c.angle_deadband_deg:
            target_vyaw = 0.0
        else:
            err_deg = angle_deg - c.angle_deadband_deg if angle_deg > 0 else angle_deg + c.angle_deadband_deg
            sign = 1.0 if c.invert_yaw else -1.0
            target_vyaw = sign * c.kp_vyaw * err_deg
            target_vyaw = max(-c.max_vyaw, min(c.max_vyaw, target_vyaw))

        if c.mode == "yaw_only":
            target_vx = 0.0
        elif distance_m <= c.stop_dist_m:
            target_vx = 0.0
        elif abs_ang > c.align_pause_deg:
            target_vx = 0.0
        else:
            if distance_m <= c.target_dist_m and self.cur_vx <= 0.02:
                target_vx = 0.0
            else:
                dist_err = max(0.0, distance_m - c.stop_dist_m)
                target_vx = min(c.max_vx, c.kp_vx * dist_err)
                if abs_ang > 20.0:
                    scale = max(0.25, 1.0 - (abs_ang - 20.0) / 35.0)
                    target_vx *= scale

        return round(target_vx, 4), round(target_vyaw, 4)

    def step(
        self,
        *,
        dt_s: float,
        enabled: bool,
        signal_fresh: bool,
        distance_m: float | None,
        angle_deg: float | None,
    ) -> tuple[float, float]:
        dt = min(0.25, max(0.005, float(dt_s)))
        c = self.config
        if not enabled or not signal_fresh or angle_deg is None:
            self._reset_yaw_guard()
            target_vx, target_vyaw = 0.0, 0.0
        else:
            locked = self._update_yaw_guard(dt, angle_deg)
            if locked != 0:
                sign = 1.0 if c.invert_yaw else -1.0
                target_vx = 0.0
                target_vyaw = round(sign * float(locked) * (0.75 * c.max_vyaw), 4)
            else:
                target_vx, target_vyaw = self.compute_target(
                    signal_fresh=signal_fresh,
                    distance_m=distance_m,
                    angle_deg=angle_deg,
                )

        self.cur_vx = _ramp(
            self.cur_vx,
            target_vx,
            c.max_accel_vx * dt,
            c.max_decel_vx * dt,
        )
        self.cur_vyaw = _ramp(
            self.cur_vyaw,
            target_vyaw,
            c.max_accel_vyaw * dt,
            c.max_accel_vyaw * dt,
        )
        if abs(self.cur_vx) < 1e-4 and target_vx == 0.0:
            self.cur_vx = 0.0
        if abs(self.cur_vyaw) < 1e-4 and target_vyaw == 0.0:
            self.cur_vyaw = 0.0
        return round(self.cur_vx, 3), round(self.cur_vyaw, 3)
