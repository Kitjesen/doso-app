"""Unit tests for uwb-follow reader, controller, brainstem codec, and HTTP service."""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from brainstem_client import DryRunBrainstemClient, decode_command_ack, encode_walk_request
from follower_controller import FollowerConfig, FollowerController
from uwb_follow_server import UwbFollowService, make_http_handler
from uwb_reader import UwbReader, UwbSample, parse_bu04_line


class UwbFollowTests(unittest.TestCase):
    def test_parse_bu04_line(self) -> None:
        raw = 'JS0066{"TWR": {"a16":"051F","R":9,"T":69247,"D":125,"P":37,"Xcm":-25,"Ycm":122}}'
        s = parse_bu04_line(raw)
        self.assertIsNotNone(s)
        assert s is not None
        self.assertEqual(s.a16, "051F")
        self.assertEqual(s.raw_d_cm, 125.0)
        self.assertEqual(s.raw_x_cm, -25.0)
        self.assertEqual(s.raw_y_cm, 122.0)
        self.assertIsNone(parse_bu04_line("not json"))

    def test_reader_filter_and_calibrate(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            cal_path = os.path.join(td, "cal.json")
            reader = UwbReader(calibration_path=cal_path, signal_timeout_s=0.5)
            reader._uwb_connected = True
            for i in range(6):
                reader.ingest_line(
                    f'JS0066{{"TWR": {{"a16":"051F","R":{i},"D":92,"P":10,"Xcm":16,"Ycm":90}}}}'
                )
            snap = reader.get_snapshot()
            self.assertTrue(snap["signal_fresh"])
            self.assertAlmostEqual(snap["distance_m"], 0.92, places=2)
            self.assertGreater(snap["angle_deg"], 8.0)

            cal_snap = reader.calibrate(known_dist_m=1.0)
            self.assertAlmostEqual(cal_snap["angle_deg"], 0.0, places=1)
            self.assertAlmostEqual(cal_snap["distance_m"], 1.0, places=2)

            # Reload from persisted file
            reader2 = UwbReader(calibration_path=cal_path)
            self.assertAlmostEqual(reader2.dist_offset_m, 0.08, places=2)

    def test_controller_yaw_only_full_ramp_and_timeout(self) -> None:
        ctrl = FollowerController(FollowerConfig(mode="yaw_only"))
        # Left angle (< 0) should command positive vyaw (turn left), vx stays 0 in yaw_only
        vx, vyaw = ctrl.step(dt_s=0.1, enabled=True, signal_fresh=True, distance_m=2.0, angle_deg=-25.0)
        self.assertEqual(vx, 0.0)
        self.assertGreater(vyaw, 0.0)

        # Inside deadband (+/- 8 deg) -> target vyaw = 0
        ctrl.reset()
        vx, vyaw = ctrl.step(dt_s=0.1, enabled=True, signal_fresh=True, distance_m=2.0, angle_deg=6.0)
        self.assertEqual(vyaw, 0.0)

        # Full mode: forward velocity capped at 0.50 m/s and ramped safely
        ctrl.update_config({"mode": "full", "max_vx": 0.50})
        ctrl.reset()
        for _ in range(30):
            vx, vyaw = ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=3.0, angle_deg=0.0)
        self.assertAlmostEqual(vx, 0.50, places=2)
        self.assertEqual(vyaw, 0.0)

        # Too close -> stops without backing up
        for _ in range(30):
            vx, vyaw = ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=0.7, angle_deg=0.0)
        self.assertEqual(vx, 0.0)

        # Signal timeout -> ramps to zero
        ctrl.cur_vx = 0.40
        vx, vyaw = ctrl.step(dt_s=0.05, enabled=True, signal_fresh=False, distance_m=2.0, angle_deg=-30.0)
        self.assertLess(vx, 0.40)

    def test_hardening_limits_whitelist_and_outlier_gate(self) -> None:
        # 1. Conservative forward acceleration limits (0.40 m/s^2, 0.65 m/s^2) and tuned yaw limits
        ctrl = FollowerController()
        self.assertEqual(ctrl.config.mode, "full")
        self.assertAlmostEqual(ctrl.config.angle_deadband_deg, 6.0, places=2)
        self.assertAlmostEqual(ctrl.config.kp_vyaw, 0.030, places=3)
        self.assertAlmostEqual(ctrl.config.max_vyaw, 1.05, places=2)
        self.assertAlmostEqual(ctrl.config.max_accel_vx, 0.40, places=2)
        self.assertAlmostEqual(ctrl.config.max_decel_vx, 0.65, places=2)
        self.assertAlmostEqual(ctrl.config.max_accel_vyaw, 1.80, places=2)
        vx, vyaw = ctrl.step(dt_s=0.1, enabled=True, signal_fresh=True, distance_m=3.0, angle_deg=-40.0)
        self.assertLessEqual(vx, 0.041)
        self.assertLessEqual(vyaw, 0.181)

        # 2. Tag whitelist + physical bounds + jump outlier gate + 5-frame reacquire
        with tempfile.TemporaryDirectory() as td:
            reader = UwbReader(calibration_path=os.path.join(td, "cal.json"), allowed_tag_a16="051F")
            reader._uwb_connected = True

            # Reject wrong tag ID
            self.assertFalse(
                reader.ingest_line('JS0066{"TWR":{"a16":"9999","R":1,"D":120,"P":0,"Xcm":0,"Ycm":120}}')
            )
            # Reject out-of-range distance (> 12m or < 0)
            self.assertFalse(
                reader.ingest_line('JS0066{"TWR":{"a16":"051F","R":2,"D":1500,"P":0,"Xcm":0,"Ycm":1500}}')
            )
            self.assertFalse(
                reader.ingest_line('JS0066{"TWR":{"a16":"051F","R":3,"D":-5,"P":0,"Xcm":0,"Ycm":5}}')
            )

            # Establish baseline at 1.20m
            for i in range(3):
                self.assertTrue(
                    reader.ingest_line(f'JS0066{{"TWR":{{"a16":"051F","R":{10+i},"D":120,"P":0,"Xcm":0,"Ycm":120}}}}')
                )
            self.assertAlmostEqual(reader.get_snapshot()["distance_m"], 1.20, places=2)

            # Single spike (+3m jump) rejected cleanly
            self.assertFalse(
                reader.ingest_line('JS0066{"TWR":{"a16":"051F","R":15,"D":450,"P":0,"Xcm":0,"Ycm":450}}')
            )
            self.assertAlmostEqual(reader.get_snapshot()["distance_m"], 1.20, places=2)

            # 5 consecutive consistent frames at 3.00m trigger re-convergence
            for i in range(4):
                self.assertFalse(
                    reader.ingest_line(f'JS0066{{"TWR":{{"a16":"051F","R":{20+i},"D":300,"P":0,"Xcm":0,"Ycm":300}}}}')
                )
            self.assertTrue(
                reader.ingest_line('JS0066{"TWR":{"a16":"051F","R":24,"D":300,"P":0,"Xcm":0,"Ycm":300}}')
            )
            self.assertAlmostEqual(reader.get_snapshot()["distance_m"], 3.00, places=2)
            self.assertGreaterEqual(reader.get_snapshot()["rejected_tags"], 1)
            self.assertGreaterEqual(reader.get_snapshot()["rejected_outliers"], 6)

    def test_phase_wrap_sign_flip_guard(self) -> None:
        ctrl = FollowerController(FollowerConfig(mode="full"))
        # Move person far-left (-45 deg) -> establish left memory
        for _ in range(3):
            vx, vyaw = ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=-45.0)
        self.assertEqual(ctrl.locked_side, 0)
        self.assertGreater(vyaw, 0.0)

        # Sudden PDOA phase wrap from far-left (-45) to far-right (+55) -> lock left turn (vyaw > 0, vx target = 0)
        for _ in range(10):
            vx, vyaw = ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=55.0)
        self.assertEqual(ctrl.locked_side, -1)
        self.assertGreater(vyaw, 0.5)
        self.assertEqual(vx, 0.0)

        # Return to original left side (-25 deg) -> immediate unlock
        ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=-25.0)
        self.assertEqual(ctrl.locked_side, 0)

        # Test center confirmation unlock (0 deg for >= 0.15s)
        ctrl.reset()
        ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=-45.0)
        ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=55.0)
        self.assertEqual(ctrl.locked_side, -1)
        ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=0.0)
        ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=0.0)
        self.assertEqual(ctrl.locked_side, -1)
        ctrl.step(dt_s=0.06, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=0.0)
        self.assertEqual(ctrl.locked_side, 0)

        # Test 3.0s safety timeout unlock (prevent infinite spin)
        ctrl.reset()
        ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=45.0)
        ctrl.step(dt_s=0.05, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=-55.0)
        self.assertEqual(ctrl.locked_side, 1)
        for _ in range(31):
            ctrl.step(dt_s=0.1, enabled=True, signal_fresh=True, distance_m=1.5, angle_deg=-55.0)
        self.assertEqual(ctrl.locked_side, 0)

    def test_protobuf_walk_request_encoding(self) -> None:
        raw = encode_walk_request("uwb-follow@bsrl1", 7, 0.25, 0.0, -0.3)
        self.assertIn(b"uwb-follow@bsrl1", raw)
        ack = decode_command_ack(b"\x08\x01\x10\x00\x18\x07")
        self.assertTrue(ack["accepted"])
        self.assertEqual(ack["sequence"], 7)

    def test_http_api_and_preempt(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            reader = UwbReader(calibration_path=os.path.join(td, "cal.json"))
            reader._uwb_connected = True
            reader.ingest_sample(
                UwbSample(
                    timestamp_mono=time.monotonic(),
                    a16="051F",
                    seq=1,
                    raw_d_cm=150.0,
                    raw_p=0.0,
                    raw_x_cm=0.0,
                    raw_y_cm=150.0,
                )
            )
            bs = DryRunBrainstemClient()
            service = UwbFollowService(
                reader=reader,
                controller=FollowerController(FollowerConfig(mode="yaw_only")),
                brainstem=bs,
                config_path=os.path.join(td, "cfg.json"),
            )
            server = ThreadingHTTPServer(("127.0.0.1", 0), make_http_handler(service))
            port = server.server_address[1]
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            try:
                def call(method: str, path: str, body: dict | None = None) -> dict:
                    data = json.dumps(body).encode("utf-8") if body is not None else None
                    req = urllib.request.Request(
                        f"http://127.0.0.1:{port}{path}",
                        data=data,
                        method=method,
                        headers={"Content-Type": "application/json"} if data is not None else {},
                    )
                    with urllib.request.urlopen(req, timeout=2.0) as resp:
                        return json.loads(resp.read().decode("utf-8"))

                st0 = call("GET", "/status")
                self.assertTrue(st0["available"])
                self.assertFalse(st0["enabled"])

                st1 = call("POST", "/start", {"mode": "full"})
                self.assertTrue(st1["enabled"])
                self.assertEqual(st1["mode"], "full")
                self.assertTrue(bs.leased)

                service.step_once(0.05)
                self.assertGreater(service.get_status()["cmd_vx"], 0.0)

                # Simulate RC preemption
                bs.force_preempt = True
                service.step_once(0.05)
                st2 = call("GET", "/status")
                self.assertFalse(st2["enabled"])
                self.assertEqual(st2["state"], "preempted")

                st3 = call("POST", "/stop", {})
                self.assertFalse(st3["enabled"])
                self.assertEqual(st3["state"], "idle")
            finally:
                server.shutdown()
                server.server_close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
