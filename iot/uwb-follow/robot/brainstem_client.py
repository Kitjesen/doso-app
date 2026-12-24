"""Lightweight gRPC client for local doso-brainstem (:13145) RobotControl lease."""
from __future__ import annotations

import struct
from typing import Any

try:
    import grpc  # type: ignore
except ImportError:  # pragma: no cover
    grpc = None

SERVICE_PREFIX = "/brainstem.api.v1.RobotControl/"
DEFAULT_CLIENT_ID = "uwb-follow@bsrl1"


def _encode_varint(value: int) -> bytes:
    if value < 0:
        value &= (1 << 64) - 1
    out = bytearray()
    while value > 0x7F:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.append(value)
    return bytes(out)


def _decode_varint(buf: bytes, pos: int) -> tuple[int, int]:
    result = 0
    shift = 0
    n = len(buf)
    while pos < n:
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if (b & 0x80) == 0:
            return result, pos
        shift += 7
        if shift >= 70:
            raise ValueError("Malformed protobuf varint")
    raise ValueError("Truncated protobuf varint")


def _iter_fields(buf: bytes) -> list[tuple[int, int, Any]]:
    pos = 0
    n = len(buf)
    fields: list[tuple[int, int, Any]] = []
    while pos < n:
        tag, pos = _decode_varint(buf, pos)
        fn = tag >> 3
        wt = tag & 0x07
        if wt == 0:
            val, pos = _decode_varint(buf, pos)
            fields.append((fn, wt, val))
        elif wt == 1:
            if pos + 8 > n:
                raise ValueError("Truncated fixed64")
            val = struct.unpack_from("<d", buf, pos)[0]
            pos += 8
            fields.append((fn, wt, val))
        elif wt == 2:
            ln, pos = _decode_varint(buf, pos)
            if pos + ln > n:
                raise ValueError("Truncated length-delimited field")
            fields.append((fn, wt, buf[pos : pos + ln]))
            pos += ln
        elif wt == 5:
            if pos + 4 > n:
                raise ValueError("Truncated fixed32")
            val = struct.unpack_from("<f", buf, pos)[0]
            pos += 4
            fields.append((fn, wt, val))
        else:
            raise ValueError(f"Unsupported wire type {wt}")
    return fields


def encode_string_field1(text: str) -> bytes:
    raw = text.encode("utf-8")
    return b"\x0a" + _encode_varint(len(raw)) + raw


def encode_vector3(x: float, y: float, z: float) -> bytes:
    return (
        b"\x09"
        + struct.pack("<d", float(x))
        + b"\x11"
        + struct.pack("<d", float(y))
        + b"\x19"
        + struct.pack("<d", float(z))
    )


def encode_walk_request(token: str, sequence: int, vx: float, vy: float, vyaw: float) -> bytes:
    vec = encode_vector3(vx, vy, vyaw)
    return (
        encode_string_field1(token)
        + b"\x10"
        + _encode_varint(int(sequence))
        + b"\x1a"
        + _encode_varint(len(vec))
        + vec
    )


def decode_control_status(buf: bytes) -> dict[str, Any]:
    fsm_kind = 0
    motor_enabled = False
    owner = 0
    critical_fault = False
    lease_active = False
    last_decision = 0
    ready_for_walk = False
    owner_id = ""
    for fn, wt, val in _iter_fields(buf):
        if fn == 1 and wt == 2:
            for sfn, swt, sval in _iter_fields(val):
                if sfn == 1 and swt == 0:
                    fsm_kind = int(sval)
        elif fn == 2 and wt == 0:
            motor_enabled = bool(val)
        elif fn == 3 and wt == 0:
            owner = int(val)
        elif fn == 4 and wt == 0:
            critical_fault = bool(val)
        elif fn == 5 and wt == 0:
            lease_active = bool(val)
        elif fn == 8 and wt == 0:
            last_decision = int(val)
        elif fn == 9 and wt == 0:
            ready_for_walk = bool(val)
        elif fn == 10 and wt == 2:
            owner_id = val.decode("utf-8", "replace")
    return {
        "fsm_kind": fsm_kind,
        "motor_output_enabled": motor_enabled,
        "owner": owner,
        "critical_motor_fault": critical_fault,
        "grpc_lease_active": lease_active,
        "last_decision": last_decision,
        "ready_for_walk": ready_for_walk,
        "owner_id": owner_id,
    }


def decode_control_lease(buf: bytes) -> dict[str, Any]:
    accepted = False
    token = ""
    reason = 0
    status: dict[str, Any] | None = None
    for fn, wt, val in _iter_fields(buf):
        if fn == 1 and wt == 0:
            accepted = bool(val)
        elif fn == 2 and wt == 2:
            token = val.decode("utf-8", "replace")
        elif fn == 4 and wt == 0:
            reason = int(val)
        elif fn == 5 and wt == 2:
            status = decode_control_status(val)
    return {"accepted": accepted, "token": token, "reason": reason, "status": status}


def decode_command_ack(buf: bytes) -> dict[str, Any]:
    accepted = False
    reason = 0
    sequence = 0
    status: dict[str, Any] | None = None
    for fn, wt, val in _iter_fields(buf):
        if fn == 1 and wt == 0:
            accepted = bool(val)
        elif fn == 2 and wt == 0:
            reason = int(val)
        elif fn == 3 and wt == 0:
            sequence = int(val)
        elif fn == 4 and wt == 2:
            status = decode_control_status(val)
    return {"accepted": accepted, "reason": reason, "sequence": sequence, "status": status}


class BrainstemClient:
    """Thin gRPC client for RobotControl lease & WalkChecked."""

    def __init__(self, addr: str = "127.0.0.1:13145", client_id: str = DEFAULT_CLIENT_ID) -> None:
        self.addr = addr
        self.client_id = client_id
        self._channel = None
        self._token: str = client_id
        self._seq: int = 0

    def _ch(self):
        if grpc is None:
            raise RuntimeError("grpcio 未安装")
        if self._channel is None:
            self._channel = grpc.insecure_channel(self.addr)
        return self._channel

    def _unary(self, method: str, payload: bytes = b"", timeout: float = 0.6) -> bytes:
        call = self._ch().unary_unary(
            SERVICE_PREFIX + method,
            request_serializer=lambda x: x,
            response_deserializer=lambda x: x,
        )
        return call(payload, timeout=timeout)

    def get_control_status(self) -> dict[str, Any]:
        raw = self._unary("GetControlStatus", b"")
        return decode_control_status(raw)

    def acquire(self) -> dict[str, Any]:
        raw = self._unary("AcquireControl", encode_string_field1(self.client_id))
        res = decode_control_lease(raw)
        if res["accepted"]:
            self._token = res["token"] or self.client_id
            self._seq = 0
        return res

    def walk_checked(self, vx: float, vy: float, vyaw: float) -> dict[str, Any]:
        self._seq += 1
        payload = encode_walk_request(self._token, self._seq, vx, vy, vyaw)
        raw = self._unary("WalkChecked", payload)
        res = decode_command_ack(raw)
        res["preempted"] = not bool(res.get("accepted"))
        return res

    def release(self) -> None:
        try:
            self._unary("ReleaseControl", encode_string_field1(self._token))
        except Exception:
            pass
        self._seq = 0


class DryRunBrainstemClient:
    """In-memory mock client used with --dry-run / --sim on PC."""

    def __init__(self) -> None:
        self.leased = False
        self.last_cmd: tuple[float, float, float] = (0.0, 0.0, 0.0)
        self.ready = True
        self.force_preempt = False

    def get_control_status(self) -> dict[str, Any]:
        return {
            "fsm_kind": 2,
            "motor_output_enabled": self.ready,
            "owner": 1 if self.leased else 0,
            "critical_motor_fault": False,
            "grpc_lease_active": self.leased,
            "last_decision": 0,
            "ready_for_walk": self.ready,
            "owner_id": DEFAULT_CLIENT_ID if self.leased else "",
        }

    def acquire(self) -> dict[str, Any]:
        self.leased = True
        return {"accepted": True, "token": DEFAULT_CLIENT_ID, "reason": 0, "status": self.get_control_status()}

    def walk_checked(self, vx: float, vy: float, vyaw: float) -> dict[str, Any]:
        if self.force_preempt:
            self.leased = False
            return {"accepted": False, "preempted": True, "reason": 2, "sequence": 0, "status": self.get_control_status()}
        self.last_cmd = (vx, vy, vyaw)
        return {"accepted": True, "preempted": False, "reason": 0, "sequence": 1, "status": self.get_control_status()}

    def release(self) -> None:
        self.leased = False
        self.last_cmd = (0.0, 0.0, 0.0)
