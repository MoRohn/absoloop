"""Web Mission Briefing (browser Launch modal) — CLI-side handshake."""
from __future__ import annotations

import json
import pathlib
import tempfile
import unittest
from unittest import mock

from tests._load import load_cli

cli = load_cli()

from absoloop_harness import briefing as ux  # noqa: E402


def _brief(**overrides) -> ux.Briefing:
    target = pathlib.Path.cwd().resolve()
    defaults = dict(
        target=str(target),
        target_name=".",
        adopting=True,
        objective="",
        delivery="local",
        engine="claude",
        model="best",
        kinds=["general"],
        engines_available=("claude",),
    )
    defaults.update(overrides)
    return ux.Briefing(**defaults)


def _zcomb_mod(outcome: dict, begin_ok: bool = True) -> mock.Mock:
    zc = mock.Mock()
    zc.DEFAULT_PORT = 3141
    zc.settings_catalog.return_value = {"engines": [
        {"id": "claude", "label": "Claude", "available": True, "models": []},
    ]}
    zc.begin_web_briefing.return_value = (
        pathlib.Path("/tmp/fake-state") if begin_ok else None)
    zc.wait_for_web_briefing.return_value = outcome
    return zc


class WebBriefingCliTests(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        patcher = mock.patch.object(pathlib.Path, "home", return_value=pathlib.Path(home.name))
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_launch_after_legacy_settings_creates_complete_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            (project / ".absoloop").mkdir()
            (project / ".absoloop/runtime.json").write_text(
                '{"engine":"claude","model":"best","max_iterations":7}', encoding="utf-8")
            config, goal = cli.scaffold_mission(
                project, "Fix the CSV export", "local", model="opus", yes=True)
            self.assertEqual(cli.validate_goal_config(config), [])
            self.assertEqual(config["max_iterations"], 7)
            self.assertEqual(config["model"], "opus")
            self.assertTrue(config["mission_id"])
            self.assertIn("builder", config["claude"])
            self.assertIn("Fix the CSV export", goal.read_text(encoding="utf-8"))

    def test_new_mission_archives_evidence_and_starts_an_independent_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            root = project / ".absoloop"
            old = cli.runtime_config("Original mission", "loop-old", "git")
            old.update(continuation={"note": "old task"}, max_iterations=7,
                       definition_of_done=["Obsolete requirement"])
            for folder in ("tmp", "checkpoints", "runs/loop-old"):
                (root / folder).mkdir(parents=True)
            records = {
                "runtime.json": json.dumps(old),
                "state.json": json.dumps({"status": "BLOCKED",
                                          "latest_agent_result": ".absoloop/tmp/result.json"}),
                "tmp/result.json": '{"summary":"old summary"}',
                "goal.md": "previous goal", "report.md": "report", "report.html": "html",
                "ledger.jsonl": '{"type":"extension","note":"old task"}',
                "tmp/monitor.json": '{"status":"BLOCKED"}',
                "checkpoints/last.json": "previous checkpoint",
            }
            for name, content in records.items():
                (root / name).write_text(content, encoding="utf-8")
            (root / "runs/loop-old/state.json").write_text("{}", encoding="utf-8")
            with cli.archive_before_mission(project, "loop-old") as settings:
                config, goal = cli.scaffold_mission(
                    project, "Write a user guide", "local", yes=True, previous_settings=settings)
            self.assertNotEqual(config["mission_id"], old["mission_id"])
            self.assertNotEqual(config["loop_id"], "loop-old")
            self.assertEqual(config["max_iterations"], 7)
            self.assertEqual(config["delivery"]["mode"], "local")
            self.assertNotIn("continuation", config)
            self.assertNotIn("Obsolete requirement", goal.read_text(encoding="utf-8"))
            for name, content in records.items():
                self.assertEqual((root / "runs/loop-old" / name).read_text(encoding="utf-8"), content)
                if name not in ("goal.md", "runtime.json"):
                    self.assertFalse((root / name).exists())

            (root / "tmp/result.json").write_text('{"summary":"new summary"}', encoding="utf-8")
            self.assertEqual(cli.mission_runs(project)[0]["summary"], "old summary")

    def test_new_mission_rollback_and_stale_or_unapproved_run_guards(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = pathlib.Path(tmp)
            root = project / ".absoloop"
            (root / "tmp").mkdir(parents=True)
            runtime = '{"loop_id":"loop-old"}'
            (root / "runtime.json").write_text(runtime, encoding="utf-8")
            for status, loop in (("COMPLETED", "wrong-loop"), ("AWAITING_APPROVAL", "loop-old"),
                                 ("EXECUTING", "loop-old"), ("FAILED", "loop-old")):
                state = json.dumps({"status": status})
                (root / "state.json").write_text(state, encoding="utf-8")
                with self.assertRaises(OSError if status == "FAILED" else ValueError):
                    with cli.archive_before_mission(project, loop):
                        self.assertEqual(status, "FAILED")
                        (root / "tmp").mkdir()
                        (root / "runtime.json").write_text("{}", encoding="utf-8")
                        raise OSError("scaffold failed")
                self.assertEqual((root / "state.json").read_text(encoding="utf-8"), state)
                self.assertEqual((root / "runtime.json").read_text(encoding="utf-8"), runtime)
                self.assertTrue((root / "tmp").is_dir())

    def test_submission_maps_to_confirmed_briefing(self):
        zc = _zcomb_mod({
            "status": "submitted",
            "submission": {
                "objective": "Fix the failing tests",
                "projectName": "my-mission",
                "engine": "claude",
                "model": "opus",
                "delivery": "git",
            },
        })
        status, confirmed = cli.web_briefing(_brief(), ux, zc)
        self.assertEqual(status, "launch")
        self.assertEqual(confirmed.objective, "Fix the failing tests")
        self.assertEqual(confirmed.engine, "claude")
        self.assertEqual(confirmed.model, "opus")
        self.assertEqual(confirmed.delivery, "git")
        self.assertEqual(confirmed.target_name, "my-mission")
        self.assertEqual(pathlib.Path(confirmed.target),
                         (pathlib.Path.cwd() / "my-mission").resolve())
        self.assertIn("tests", confirmed.kinds)
        zc.mark_launch_status.assert_called_once_with(
            pathlib.Path("/tmp/fake-state"), "launched")

    def test_bogus_engine_and_delivery_fall_back_to_request_defaults(self):
        zc = _zcomb_mod({
            "status": "submitted",
            "submission": {
                "objective": "Ship it",
                "projectName": ".",
                "engine": "not-an-engine",
                "delivery": "not-a-mode",
            },
        })
        status, confirmed = cli.web_briefing(_brief(), ux, zc)
        self.assertEqual(status, "launch")
        self.assertEqual(confirmed.engine, "claude")
        self.assertEqual(confirmed.delivery, "local")

    def test_cancelled_aborts(self):
        zc = _zcomb_mod({"status": "cancelled"})
        status, confirmed = cli.web_briefing(_brief(), ux, zc)
        self.assertEqual(status, "abort")
        self.assertIsNone(confirmed)

    def test_dashboard_failure_falls_back_to_terminal(self):
        zc = _zcomb_mod({}, begin_ok=False)
        status, confirmed = cli.web_briefing(_brief(), ux, zc)
        self.assertEqual(status, "fallback")
        self.assertIsNone(confirmed)

    def test_begin_exception_falls_back_to_terminal(self):
        zc = _zcomb_mod({})
        zc.begin_web_briefing.side_effect = RuntimeError("no node")
        status, confirmed = cli.web_briefing(_brief(), ux, zc)
        self.assertEqual(status, "fallback")
        self.assertIsNone(confirmed)

    def test_empty_objective_submission_falls_back(self):
        zc = _zcomb_mod({"status": "submitted",
                         "submission": {"objective": "   "}})
        status, confirmed = cli.web_briefing(_brief(), ux, zc)
        self.assertEqual(status, "fallback")
        self.assertIsNone(confirmed)
        zc.mark_launch_status.assert_called_once()
        self.assertEqual(zc.mark_launch_status.call_args[0][1], "error")


if __name__ == "__main__":
    unittest.main()
