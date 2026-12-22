"""Budget-exempt final report pass (`report_beyond_budget`).

When a mission stops on an exhausted budget without a readable structured
agent report, the runner is allowed one bounded read-only agent pass beyond
the mission caps so report.md still says what actually happened.
"""
from __future__ import annotations

import json
import pathlib
import tempfile
import unittest
from unittest import mock

from tests._load import load_cli, load_runner
from absoloop_harness import report_doc

run = load_runner()


def _runtime(**over):
    base = {
        "objective": "demo objective",
        "definition_of_done": ["it works"],
        "max_cost_usd": 10.0,
        "codex": {
            "critic": {"sandbox": "read-only", "max_budget_usd": 2.0,
                       "max_wall_seconds": 600},
        },
    }
    base.update(over)
    return base


class FinalReportRun(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        mission = self.root / ".absoloop"
        for name, value in (
            ("ABS", mission),
            ("STATE_PATH", mission / "state.json"),
            ("CHECKPOINTS", mission / "checkpoints"),
            ("RUNTIME_PATH", mission / "runtime.json"),
            ("LEDGER_PATH", mission / "ledger.jsonl"),
            ("LIVE_PATH", mission / "live.jsonl"),
            ("RESULT_SCHEMA", mission / "result.schema.json"),
            ("ROOT", self.root),
            ("TMP", self.root / ".absoloop" / "tmp"),
        ):
            patcher = mock.patch.object(run, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        monitor = mock.patch.object(run, "MONITOR")
        monitor.start()
        self.addCleanup(monitor.stop)
        run.TMP.mkdir(parents=True, exist_ok=True)
        run.RESULT_SCHEMA.write_text('{"type":"object"}', encoding="utf-8")
        chime = mock.patch.object(run, "chime_mission")
        chime.start()
        self.addCleanup(chime.stop)

    def test_disabled_knob_skips_the_run(self):
        state = run.State(mission_id="m1", cost_usd=10.0, iteration=1)
        with mock.patch.object(run, "run_codex") as run_codex:
            run.final_report_run(_runtime(report_beyond_budget=False),
                                 state, "codex")
        run_codex.assert_not_called()
        self.assertEqual(state.cost_usd, 10.0)

    def test_skips_when_latest_result_already_has_a_summary(self):
        result = run.TMP / "iteration-0003-agent-result.json"
        result.write_text(json.dumps({"done": False, "summary": "did things"}),
                          encoding="utf-8")
        state = run.State(mission_id="m1", cost_usd=10.0, iteration=3,
                          latest_agent_result=str(result.relative_to(self.root)))
        with mock.patch.object(run, "run_codex") as run_codex:
            run.final_report_run(_runtime(), state, "codex")
        run_codex.assert_not_called()

    def test_runs_beyond_the_cap_and_accounts_the_cost(self):
        state = run.State(mission_id="m1", cost_usd=10.0, iteration=4)

        def fake_run_codex(prompt, cfg, pricing, out_path, schema_path,
                           label="", model=""):
            self.assertIn("final mission report", prompt)
            self.assertEqual(cfg["sandbox"], "read-only")
            out_path.write_text(json.dumps({
                "done": False, "summary": "budget ran out mid-build",
            }), encoding="utf-8")
            return run.AgentRun(0, 1.25, True, None, out_path, tokens=1000)

        with mock.patch.object(run, "run_codex", side_effect=fake_run_codex):
            run.final_report_run(_runtime(), state, "codex")

        self.assertAlmostEqual(state.cost_usd, 11.25)  # over the $10 cap
        self.assertEqual(state.tokens_total, 1000)
        self.assertEqual(
            state.latest_agent_result,
            str(pathlib.Path(".absoloop/tmp/"
                             "iteration-0004-final-report-agent-result.json")))

    def test_failed_reporter_run_keeps_previous_pointer(self):
        state = run.State(mission_id="m1", cost_usd=10.0, iteration=2,
                          latest_agent_result=None)

        def fake_run_codex(prompt, cfg, pricing, out_path, schema_path,
                           label="", model=""):
            return run.AgentRun(1, 2.0, False, None, out_path)

        with mock.patch.object(run, "run_codex", side_effect=fake_run_codex):
            run.final_report_run(_runtime(), state, "codex")

        self.assertIsNone(state.latest_agent_result)
        self.assertEqual(state.inexact_cost_events, 1)


    def test_unreadable_result_is_not_promoted_or_retried_on_resume(self):
        state = run.State(mission_id="m1", iteration=2, latest_agent_result="prior.json")
        with mock.patch.object(run, "stream_process", return_value=(0, False, "", "")) as proc:
            for _ in range(2):
                run.stop(state, "cost_budget", "BUDGET_EXHAUSTED", _runtime(), "codex")
                state = run.State(**run.load_json(run.STATE_PATH))
        proc.assert_called_once()
        self.assertEqual(state.latest_agent_result, "prior.json")
        self.assertEqual(state.cost_usd, 2.0)

    def test_unavailable_reporter_still_saves_terminal_state_and_archive(self):
        state = run.State(mission_id="m1", iteration=2)
        with mock.patch.object(run, "run_codex", side_effect=FileNotFoundError("codex")):
            code = run.stop(state, "wall_clock_budget", "BUDGET_EXHAUSTED", _runtime(), "codex")
        self.assertEqual(code, 2)
        self.assertEqual(run.load_json(run.STATE_PATH)["status"], "BUDGET_EXHAUSTED")
        self.assertTrue((run.ABS / "reports/m1/report.md").is_file())

    def test_reporter_is_read_only_and_cannot_approve_or_inflate_builder_counts(self):
        runtime = _runtime(claude={"critic": {"permission_mode": "acceptEdits",
                                              "max_turns": 3, "max_budget_usd": 2}})
        state = run.State(mission_id="m1", iteration=1)
        summary = "Only the import was fixed. Tests still fail."

        def stream(command, timeout, callback, **kwargs):
            self.assertEqual(command[command.index("--permission-mode") + 1], "plan")
            payload = json.dumps({"type": "result", "total_cost_usd": 0.75,
                                  "structured_output": {"done": True, "summary": summary}})
            callback(payload)
            return 0, False, payload, ""

        with mock.patch.object(run, "stream_process", side_effect=stream):
            code = run.stop(state, "iteration_budget", "BUDGET_EXHAUSTED", runtime, "claude")
        self.assertEqual(code, 2)
        self.assertEqual(state.status, "BUDGET_EXHAUSTED")
        self.assertEqual(state.cost_usd, 0.75)
        self.assertIn(summary, (run.ABS / "reports/m1/report.md").read_text(encoding="utf-8"))
        report = report_doc.collect_report(self.root)
        self.assertEqual(report.agent_runs, 1)
        self.assertEqual(report.highlights, [])
        self.assertEqual(report.final_summary, summary)
        self.assertIn("Final report", report.timeline[0].title)
        self.assertIn(summary, report_doc.render_markdown(report))
        self.assertIn(summary, report_doc.render_html(report))

    def test_grok_reporter_reads_stream_without_write_tools(self):
        runtime = _runtime(grok={"critic": {"permission_profile": "edit",
                                            "max_turns": 3, "max_budget_usd": 2}})
        state = run.State(mission_id="m1", iteration=1)
        def stream(command, timeout, callback):
            self.assertEqual(command[command.index("--tools") + 1], "read_file,grep,list_dir,glob")
            prompt = pathlib.Path(command[command.index("--prompt-file") + 1])
            self.assertIn("Do not write any files", prompt.read_text(encoding="utf-8"))
            event = json.dumps({"type": "text", "data": json.dumps({"summary": "Unfinished"})})
            callback(event)
            callback(json.dumps({"type": "end", "total_cost_usd": 0.25}))
            return 0, False, event, ""
        with mock.patch.object(run, "stream_process", side_effect=stream):
            run.final_report_run(runtime, state, "grok")
        self.assertEqual(run.agent_summary(self.root / state.latest_agent_result), "Unfinished")
        self.assertEqual(state.cost_usd, 0.25)

    def test_provider_limit_stops_builder_and_critic_without_retry(self):
        for role in ("builder", "critic"):
            with self.subTest(role=role):
                run.STATE_PATH.unlink(missing_ok=True)
                runtime = load_cli().runtime_config("demo", "loop", "local")
                runtime.update(min_iterations=1, max_iterations=4)
                run.atomic_write_json(run.RUNTIME_PATH, runtime)

                def stream(command, timeout, callback, **kwargs):
                    blocked = role == "builder" or proc.call_count == 2
                    payload = json.dumps({"type": "result", "is_error": blocked,
                                          "subtype": "success", "api_error_status": 429 if blocked else 200,
                                          "total_cost_usd": 0.5,
                                          "structured_output": {"done": True, "recommendation": "PASS"}})
                    callback(payload)
                    return 0, False, payload, ""

                with mock.patch.object(run.sys, "argv", ["runner", "--engine", "claude"]), \
                        mock.patch.object(run, "stream_process", side_effect=stream) as proc:
                    self.assertEqual(run.main(), 2)
                state = run.load_json(run.STATE_PATH)
                self.assertEqual(state["status"], "BLOCKED")
                self.assertEqual(state["stop_reason"], "provider_rate_limit")
                self.assertEqual(state["iteration"], 1)
                self.assertEqual(proc.call_count, 1 if role == "builder" else 2)
                self.assertEqual(state["cost_usd"], proc.call_count * 0.5)


if __name__ == "__main__":
    unittest.main()
