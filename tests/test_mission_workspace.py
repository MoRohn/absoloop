"""A new mission cannot accidentally adopt the launcher's old deliverables."""
from __future__ import annotations

import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from absoloop_harness import report_doc, zcomb
from tests._load import load_cli, load_runner

cli = load_cli()
runner = load_runner()


class MissionWorkspaceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = pathlib.Path(temp.name).resolve()
        self.project = self.home / "launcher"
        self.root = self.project / ".absoloop"
        self.old = self.project / "presentations/old/README.md"
        self.old.parent.mkdir(parents=True)
        self.old.write_text("old content", encoding="utf-8")
        self.root.mkdir()
        home = mock.patch.object(pathlib.Path, "home", return_value=self.home)
        home.start()
        self.addCleanup(home.stop)

    def scaffold(self, **kwargs):
        return cli.scaffold_mission(
            self.project, "Create three business ideas for a specialized AI agent",
            "local", yes=True, **kwargs)

    def test_restart_keeps_files_but_does_not_reuse_them(self):
        first, _ = self.scaffold()
        old_work = pathlib.Path(first["workspace"]) / "notes.md"
        old_work.write_text("old", encoding="utf-8")
        self.assertEqual(cli.restart_command(["-C", str(self.project), "-y"]), 0)
        new, goal = self.scaffold()
        workspace = pathlib.Path(new["workspace"])
        self.assertNotEqual(first["workspace"], new["workspace"])
        self.assertNotIn(self.project, workspace.parents)
        self.assertFalse((workspace / "presentations").exists())
        self.assertFalse((workspace / "notes.md").exists())
        self.assertEqual(old_work.read_text(encoding="utf-8"), "old")
        self.assertTrue(self.old.is_file())
        text = goal.read_text(encoding="utf-8")
        self.assertIn("Do not search parent", text)
        self.assertNotIn("Reproduce the failing tests", text)
        self.assertNotIn("Study existing patterns", text)
        self.assertEqual(zcomb.build_bridge_state(self.project)["metrics"]["workspace"], str(workspace))

    def test_new_after_finished_archive_and_explicit_continuation(self):
        old, _ = self.scaffold()
        (self.root / "state.json").write_text('{"status":"STOPPED"}', encoding="utf-8")
        (self.root / "tmp/result.json").write_text("first", encoding="utf-8")
        report = self.root / "reports" / old["loop_id"]
        report.mkdir(parents=True)
        (report / "report.md").write_text("# Old report", encoding="utf-8")
        with cli.archive_before_mission(self.project, old["loop_id"]) as settings:
            new, _ = self.scaffold(previous_settings=settings)
        self.assertNotEqual(new["workspace"], old["workspace"])
        board = zcomb.build_bridge_state(self.project)
        self.assertNotIn(old["loop_id"], json.dumps(board["tasks"]))
        self.assertTrue((report / "report.md").exists())
        state = {"status": "STOPPED", "mission_id": new["mission_id"]}
        (self.root / "state.json").write_text(json.dumps(state), encoding="utf-8")
        self.assertEqual(cli.extend_mission(self.project, state, "claude", "continue",
                                            None, None, None, start=False), 0)
        self.assertEqual(cli.load_runtime(self.project)["workspace"], new["workspace"])
        (self.root / "tmp/result.json").write_text("second", encoding="utf-8")
        earlier = next(r for r in cli.mission_runs(self.project) if r["loop_id"] == old["loop_id"])
        self.assertIsNotNone(cli.prepare_previous_run(self.project, earlier))
        self.assertEqual(cli.load_runtime(self.project)["workspace"], old["workspace"])
        self.assertEqual((self.root / "tmp/result.json").read_text(encoding="utf-8"), "first")

    def test_use_project_is_explicit(self):
        config, _ = self.scaffold(use_project=True)
        self.assertNotIn("workspace", config)
        self.assertTrue(self.old.is_file())

    @unittest.skipUnless(shutil.which("git"), "requires git")
    def test_report_and_delivery_ignore_old_untracked_work(self):
        subprocess.run(["git", "init", "-q"], cwd=self.project, check=True)
        config, _ = self.scaffold()
        work = pathlib.Path(config["workspace"])
        (work / "plan.md").write_text("New work", encoding="utf-8")
        self.assertEqual(report_doc.collect_report(self.project).changed_files, ["plan.md"])
        out = self.home / "pack"
        config["delivery"] = {"mode": "out", "out_dir": str(out)}
        with mock.patch.object(runner, "WORKSPACE", work), \
                mock.patch.object(runner, "ROOT", self.project), \
                mock.patch.object(runner, "ABS", self.root), \
                mock.patch.object(runner, "LEDGER_PATH", self.root / "ledger.jsonl"), \
                mock.patch.object(runner, "STATE_PATH", self.root / "state.json"):
            self.assertTrue(runner.deliver_results(config, runner.State(mission_id="test")))
        self.assertEqual([p.name for p in (out / "files").iterdir()], ["plan.md"])
        self.assertNotIn("presentations", (out / "report.md").read_text(encoding="utf-8"))

    @unittest.skipIf(os.name == "nt", "POSIX fake provider executable")
    def test_all_providers_run_builder_and_critic_in_fresh_folder(self):
        fake = self.home / "bin"
        fake.mkdir()
        for engine in ("claude", "codex", "grok"):
            script = fake / engine
            script.write_text("""#!/usr/bin/env python3
import json, os, pathlib, sys
args = sys.argv
cwd = pathlib.Path.cwd()
assert not (cwd / 'presentations').exists()
assert str(cwd) == os.environ['PWD']
assert 'ZCOMB_PROJECT' not in os.environ
assert os.environ['OLD_PROJECT'] not in ' '.join(args)
prompt = args[-1]
if '--prompt-file' in args:
    assert args[args.index('--cwd') + 1] == str(cwd)
    prompt = pathlib.Path(args[args.index('--prompt-file') + 1]).read_text()
assert 'Do not search parent' in prompt
critic = 'The builder claims' in prompt
with open(os.environ['TRACE'], 'a') as trace:
    print(json.dumps([str(cwd), critic]), file=trace)
if critic:
    assert (cwd / 'plan.md').read_text() == 'new plan'
    data = dict(recommendation='PASS', summary='reviewed', blocking_findings=[])
else:
    (cwd / 'plan.md').write_text('new plan')
    data = dict(done=True, summary='written', changed_artifacts=['plan.md'])
if '-o' in args:
    pathlib.Path(args[args.index('-o')+1]).write_text(json.dumps(data))
elif '--prompt-file' in args:
    print(json.dumps(dict(type='text', data=json.dumps(data))))
else:
    print(json.dumps(dict(type='result', subtype='success', total_cost_usd=0.02, structured_output=data)))
""", encoding="utf-8")
            script.chmod(0o755)
        for engine in ("claude", "codex", "grok"):
            with self.subTest(engine=engine):
                self.assertEqual(cli.restart_command(["-C", str(self.project), "-y"]), 0)
                config, _ = self.scaffold()
                config.update(max_iterations=1, min_iterations=1, report_beyond_budget=False)
                (self.root / "runtime.json").write_text(json.dumps(config), encoding="utf-8")
                trace = self.home / (engine + ".trace")
                env = dict(os.environ, TRACE=str(trace), OLD_PROJECT=str(self.project),
                           ZCOMB_PROJECT=str(self.project), ABSOLOOP_CHIME="0", CI="1",
                           PATH=str(fake) + os.pathsep + os.environ["PATH"])
                result = subprocess.run(
                    [sys.executable, "scripts/absoloop-run", "--engine", engine],
                    cwd=self.project, env=env, capture_output=True, text=True, timeout=30)
                self.assertEqual(result.returncode, 3, result.stdout + result.stderr)
                self.assertEqual([json.loads(line) for line in trace.read_text().splitlines()],
                                 [[config["workspace"], False], [config["workspace"], True]])
                self.assertFalse((self.project / "plan.md").exists())
                self.assertEqual(self.old.read_text(encoding="utf-8"), "old content")


if __name__ == "__main__":
    unittest.main()
