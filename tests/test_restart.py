"""Mission restart: factory-reset wipe of runs/objectives under .absoloop/."""
from __future__ import annotations

import json
import pathlib
import tempfile
import time
import unittest
from unittest import mock

from absoloop_harness import zcomb
from tests._load import load_cli

cli = load_cli()


def _write(path: pathlib.Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(payload, str):
        path.write_text(payload, encoding="utf-8")
    else:
        path.write_text(json.dumps(payload), encoding="utf-8")


def _seed_history(project: pathlib.Path) -> pathlib.Path:
    abs_dir = project / ".absoloop"
    _write(abs_dir / "state.json", {
        "status": "COMPLETED",
        "iteration": 3,
        "mission_id": "ABS-42",
    })
    _write(abs_dir / "runtime.json", {"objective": "old work", "loop_id": "ABS-42"})
    _write(abs_dir / "goal.md", "# Goal\n\nold contract\n")
    _write(abs_dir / "ledger.jsonl", '{"type":"start"}\n')
    _write(abs_dir / "report.md", "# Report\n")
    _write(abs_dir / "report.html", "<html></html>")
    _write(abs_dir / "reports/ABS-40/report.md", "# Archived report\n")
    _write(abs_dir / "reports/ABS-40/meta.json", {"objective": "archived work"})
    _write(abs_dir / "checkpoints" / "0003-done.json", {"status": "COMPLETED"})
    _write(abs_dir / "tmp" / "monitor.json", {"status": "COMPLETED", "live": False})
    _write(abs_dir / "runs" / "ABS-41" / "state.json", {"status": "COMPLETED"})
    _write(abs_dir / "runs" / "ABS-41" / "goal.md", "# old\n")
    _write(abs_dir / "worktrees" / "run-1" / "builder" / "marker.txt", "x")
    _write(abs_dir / "zcomb" / "state" / "activity.jsonl", '{"e":1}\n')
    _write(abs_dir / "schedules" / "nightly.toml", "name = 'nightly'\n")
    _write(abs_dir / "schedules" / "history.jsonl", '{"fired":1}\n')
    # Scaffold kept across factory reset
    _write(abs_dir / "schemas" / "agent-result.schema.json", {"type": "object"})
    _write(abs_dir / "prompts" / "builder.md", "build\n")
    return abs_dir


class RestartCommandTests(unittest.TestCase):
    def test_restart_requires_absoloop_dir(self):
        with tempfile.TemporaryDirectory() as tmp:
            code = cli.restart_command(["-C", tmp, "--yes"])
            self.assertEqual(code, 1)

    def test_restart_wipes_history_keeps_scaffold(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            abs_dir = _seed_history(project)

            code = cli.restart_command(["-C", str(project), "--yes"])
            self.assertEqual(code, 0)

            for name in ("state.json", "runtime.json", "goal.md", "ledger.jsonl",
                         "report.md", "report.html"):
                self.assertFalse((abs_dir / name).exists(), name)
            for name in ("checkpoints", "tmp", "runs", "worktrees", "reports", "zcomb"):
                self.assertFalse((abs_dir / name).exists(), name)
            self.assertFalse((abs_dir / "schedules" / "history.jsonl").exists())
            self.assertTrue((abs_dir / "schedules" / "nightly.toml").is_file())
            self.assertTrue((abs_dir / "schemas" / "agent-result.schema.json").is_file())
            self.assertTrue((abs_dir / "prompts" / "builder.md").is_file())

    def test_restart_empty_history_ok(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            (project / ".absoloop" / "schemas").mkdir(parents=True)
            code = cli.restart_command(["-C", str(project), "--yes"])
            self.assertEqual(code, 0)

    def test_restart_declined_confirmation(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            _seed_history(project)
            with mock.patch("sys.stdin") as stdin:
                stdin.isatty.return_value = True
                with mock.patch("builtins.input", return_value="n"):
                    code = cli.restart_command(["-C", str(project)])
            self.assertEqual(code, 1)
            self.assertTrue((project / ".absoloop" / "state.json").is_file())

    def test_restart_non_tty_requires_yes(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            _seed_history(project)
            with mock.patch("sys.stdin") as stdin:
                stdin.isatty.return_value = False
                code = cli.restart_command(["-C", str(project)])
            self.assertEqual(code, 1)
            self.assertTrue((project / ".absoloop" / "state.json").is_file())

    def test_restart_stops_live_loop_then_wipes(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            abs_dir = _seed_history(project)
            now = time.time()
            fake_pid = 515151
            _write(abs_dir / "state.json", {
                "status": "EXECUTING",
                "iteration": 1,
                "mission_id": "ABS-99",
            })
            _write(abs_dir / "tmp" / "monitor.json", {
                "schema": 1,
                "pid": fake_pid,
                "heartbeat_ts": now,
                "status": "EXECUTING",
                "mission_id": "ABS-99",
            })
            with mock.patch.object(cli, "pid_alive", side_effect=[True, True, False]), \
                 mock.patch.object(cli, "terminate_mission_pid",
                                   return_value=True) as term:
                code = cli.restart_command(["-C", str(project), "--yes"])
            self.assertEqual(code, 0)
            term.assert_called_once_with(fake_pid)
            self.assertFalse((abs_dir / "state.json").exists())
            self.assertFalse((abs_dir / "tmp").exists())

    def test_restart_publishes_clean_board_and_does_not_resurrect_reports(self):
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(zcomb, "_kick_extension_worker"):
            project = pathlib.Path(tmp).resolve()
            root = _seed_history(project)
            _write(project / "source.txt", "keep")
            _write(zcomb.ui_settings_path(project), {"theme": "light"})
            _write(root / "tmp/live.jsonl", {
                "ts": time.time(), "agent": "builder", "kind": "say", "detail": "old update",
            })
            board = zcomb.sync_state(project)
            self.assertIn("old update", (board / "activity.jsonl").read_text(encoding="utf-8"))
            self.assertIn("report-ABS-40", (board / "tasks.json").read_text(encoding="utf-8"))
            _write(board / "launch.json", {"status": "pending", "request": {"objective": "old"}})

            def read(name):
                return json.loads((board / name).read_text(encoding="utf-8"))

            for _ in range(2):
                previous = zcomb.reset_id(project)
                self.assertEqual(cli.restart_command(["-C", str(project), "-y"]), 0)
                current = zcomb.reset_id(project)
                self.assertTrue(current)
                self.assertNotEqual(previous, current)
                # The immediate snapshot works even when no detached bridge is running.
                self.assertEqual(read("metrics.json")["resetId"], current)
                zcomb.sync_state(project)
                metrics = read("metrics.json")
                self.assertEqual(metrics["resetId"], current)
                self.assertEqual(metrics["status"], "IDLE")
                self.assertEqual(metrics["objectiveHistory"], [])
                self.assertEqual(metrics["newMission"]["objective"], "")
                self.assertFalse(metrics["newMission"].get("previousLoopId"))
                self.assertEqual([t["id"] for t in read("tasks.json")["tasks"]], ["task-waiting"])
                self.assertTrue(all(not a["currentTask"] for a in read("agents.json")["agents"]))
                self.assertFalse(read("run-results.json")["available"])
                self.assertFalse((board / "activity.jsonl").read_bytes())
                self.assertFalse((board / "launch.json").exists())
                self.assertFalse((root / "reports").exists())
                self.assertEqual(zcomb.read_ui_settings(project)["theme"], "light")
                self.assertEqual((project / "source.txt").read_text(encoding="utf-8"), "keep")

    def test_restart_declines_stale_dashboard_confirmation(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            root = _seed_history(project)
            for guard in ("--expected-loop=ABS-41", "--expected-reset=obsolete"):
                self.assertNotEqual(cli.restart_command(["-C", tmp, "-y", guard]), 0)
                self.assertTrue((root / "state.json").exists())
                self.assertTrue((root / "reports").exists())

    def test_dashboard_restart_does_not_interrupt_a_pending_extend(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = _seed_history(pathlib.Path(tmp))
            _write(root / "zcomb/restarting.json", {"action": "extend", "ts": time.time()})
            code = cli.restart_command(["-C", tmp, "-y", "--expected-loop=ABS-42"])
            self.assertNotEqual(code, 0)
            self.assertTrue((root / "runtime.json").exists())

    def test_restart_keeps_history_if_runner_survives(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = _seed_history(pathlib.Path(tmp))
            _write(root / "tmp/monitor.json", {"pid": 515151, "heartbeat_ts": time.time()})
            with mock.patch.object(cli, "pid_alive", return_value=True), \
                    mock.patch.object(cli, "terminate_mission_pid", return_value=False):
                self.assertEqual(cli.restart_command(["-C", tmp, "-y"]), 2)
            self.assertTrue((root / "runtime.json").exists())
            self.assertTrue((root / "reports").exists())
            self.assertFalse((root / "restart.json").exists())

    def test_restart_cancels_pending_cli_briefing(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp).resolve()
            board = zcomb.project_state_dir(project)
            _write(board / "launch.json", {"status": "pending"})

            def restart(_delay):
                self.assertEqual(cli.restart_command(["-C", tmp, "-y"]), 0)

            with mock.patch.object(zcomb.time, "sleep", side_effect=restart):
                self.assertEqual(zcomb.wait_for_web_briefing(board), {"status": "cancelled"})

    def test_factory_reset_helper_returns_labels(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            abs_dir = _seed_history(project)
            wiped = cli.factory_reset_project(abs_dir)
            self.assertIn("state.json", wiped)
            self.assertIn("runs/", wiped)
            self.assertIn("schedules/history.jsonl", wiped)


if __name__ == "__main__":
    unittest.main()
