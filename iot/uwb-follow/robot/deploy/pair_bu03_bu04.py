"""Auto-detect and pair a brand-new Ai-Thinker BU03-Kit (Tag) + BU04-Kit (Anchor) over TTL.

Usage:
    python pair_bu03_bu04.py COM8 COM11
    python pair_bu03_bu04.py /dev/ttyUSB0 /dev/ttyUSB1
"""
from __future__ import annotations

import re
import sys
import time

import serial  # type: ignore


def send_cmd(s: serial.Serial, cmd: str, wait: float = 0.35) -> str:
    s.reset_input_buffer()
    s.write((cmd + "\r\n").encode("ascii"))
    time.sleep(wait)
    return s.read(s.in_waiting or 2048).decode("utf-8", errors="replace").strip()


def detect_board(port: str) -> str:
    with serial.Serial(port, 115200, timeout=0.5) as s:
        time.sleep(0.2)
        if "OK" not in send_cmd(s, "AT"):
            raise RuntimeError(f"{port}: AT no OK (ensure TTL Type-C port is plugged)")
        resp = send_cmd(s, "AT+GETSENSOR")
        return "BU03" if "ERR" not in resp else "BU04"


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("Usage: python pair_bu03_bu04.py <TTL_PORT_1> <TTL_PORT_2>")
        return 2
    p1, p2 = argv
    roles = {p1: detect_board(p1), p2: detect_board(p2)}
    print("Detected:", roles)
    if set(roles.values()) != {"BU03", "BU04"}:
        raise RuntimeError(f"Expected one BU03 and one BU04, got {roles}")

    tag_port = p1 if roles[p1] == "BU03" else p2
    anchor_port = p1 if roles[p1] == "BU04" else p2

    # 1. Configure BU03-Kit as PDOA Tag
    print(f"\n[1/3] Configuring BU03-Kit Tag on {tag_port} ...")
    with serial.Serial(tag_port, 115200, timeout=0.5) as s:
        send_cmd(s, "AT+SETUWBMODE=1")
        if "ERR" in send_cmd(s, "AT+SETCFG=0,0,1,1"):
            send_cmd(s, "AT+SETCFG=0,0,1,1,0")
        send_cmd(s, "AT+SAVE", wait=1.0)
        boot = send_cmd(s, "AT+RESTART", wait=2.0)
        print("  mode:", send_cmd(s, "AT+GETUWBMODE"))
        print("  cfg :", send_cmd(s, "AT+GETCFG"))
        m = re.search(r"([0-9A-Fa-f]{16})", boot)
        hint_addr = m.group(1).upper() if m else None
        if hint_addr:
            print("  tag addr64:", hint_addr)

    # 2. Configure BU04-Kit as PDOA Anchor (JSON + filter enabled)
    print(f"\n[2/3] Configuring BU04-Kit Anchor on {anchor_port} ...")
    with serial.Serial(anchor_port, 115200, timeout=0.5) as s:
        send_cmd(s, "AT+SETUWBMODE=1")
        if "ERR" in send_cmd(s, "AT+SETCFG=0,1,1,1"):
            send_cmd(s, "AT+SETCFG=0,1,1,1,1")
        send_cmd(s, "AT+FILTER=1")
        send_cmd(s, "AT+USER_CMD=0")
        send_cmd(s, "AT+SAVE", wait=1.0)
        send_cmd(s, "AT+RESTART", wait=2.5)

        # 3. Discover and pair Tag into KList
        print(f"\n[3/3] Pairing BU03 Tag into BU04 Anchor KList ...")
        addr64 = hint_addr
        already = False
        for _ in range(6):
            klist = send_cmd(s, "AT+GETKLIST")
            if addr64 and addr64 in klist.upper():
                already = True
                break
            dlist = send_cmd(s, "AT+GETDLIST")
            m = re.search(r'"([0-9A-Fa-f]{16})"', dlist)
            if m:
                addr64 = m.group(1).upper()
                break
            time.sleep(1.0)

        if not addr64:
            raise RuntimeError("No BU03 tag discovered after 6 polls")
        addr16 = addr64[-4:]
        if not already:
            resp = send_cmd(s, f"AT+ADDTAG={addr64},{addr16},1,64,0")
            if "ERR" in resp:
                raise RuntimeError(f"AT+ADDTAG failed: {resp}")
            send_cmd(s, "AT+SAVE", wait=1.0)
            send_cmd(s, "AT+RESTART", wait=2.2)

        print("  Final KList:", send_cmd(s, "AT+GETKLIST"))
        print(f"\nDONE! Tag a64={addr64} (a16={addr16}) paired and saved.")
        print("Next: move BU04-Kit Type-C cable from TTL port to USB port on the robot.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
