# ZComb — Absoloop's default Kanban UI

Default live view for Absoloop’s **Synergetic Loops** — vendored
[ZCombinator](https://github.com/BLERBZ/zcomb) monitoring dashboard, wired in
as a browser Kanban / activity UI. Bare `absoloop` / `absoloop new` opens it
automatically on mission launch.

## What you get

- A **Mission objective** field above the board before the first run
- Agent cards for the builder, critic, and spawned teammates
- Kanban columns driven by Absoloop mission phase
- Live activity feed bridged from `.absoloop/tmp/live.jsonl`
- Metrics (iteration, spend, heartbeat) from `monitor.json`

Absoloop owns the bridge (`absoloop_harness/zcomb.py`). The React app under
`monitor/` stays a thin viewer over ZComb state files.

## Start from Absoloop

```bash
absoloop                             # briefing/launch — Kanban opens by default
absoloop --use-project "Make tests pass"   # use this repository
absoloop zcomb -C ./my-mission       # dashboard only (monitor a running mission)
absoloop zcomb --port 3141 --no-browser
absoloop --watch                     # launch with the terminal watcher instead
```

Requires **Node.js 18+**. On first run Absoloop installs `monitor/` deps and
builds the React app, then bridges telemetry into `.absoloop/zcomb/state/`.
Without Node, launches fall back to the classic terminal watcher.

Dashboard default: [http://localhost:3141](http://localhost:3141)

Opening the dashboard alone starts no work. On a local board with no current run,
type a **Mission objective** and choose **Review mission**. Check the project
path, engine, model, delivery and limits, then choose **Launch mission**.
**Back** returns to your draft. Active runs show the objective read-only.
After a completed, failed, blocked, stopped, rejected or budget-exhausted loop,
enter a **New mission objective** below the previous objective. Review and launch
to archive the previous loop in `.absoloop/runs/<loop_id>/`. The new mission
keeps configured limits and starts with fresh counters, history and completion
criteria. By default the builder, critic, checks and delivery use a new folder
under `~/AbsoLoop-Missions/`. See **Mission files** or `absoloop status` for
the path. Select **Use existing project files** to work in the original
project, including previous outputs. This choice applies to one mission. Use **Resume** or
**Extend** to continue the existing work instead. A live run or pending
approval keeps new launches disabled.

## Restart with a blank board

Choose **Restart** in the full or compact monitor, or run `absoloop restart -C ./my-mission`.
Confirm the project path before continuing. Restart stops the live loop and
permanently clears the project's AbsoLoop mission history, including archived
runs, reports, messages, checkpoints, managed worktrees and schedule history.
Project files, mission work folders, schedule definitions and dashboard preferences stay in place.

Open dashboards clear their cards, dialogs, filters and drafts on the next
refresh and focus the empty **Mission objective** field. Restart leaves the
project idle until you launch a mission. To stop work and keep the checkpoint
for later, use **Abort**.

## Switching to the terminal Watcher

The gear menu (top right) has a **Monitor** setting with two options:

- **ZComb UI** — this browser dashboard (default)
- **Watcher (CLI)** — opens `absoloop watch` in a new terminal window and
  becomes the default monitor for this project

The choice persists in `.absoloop/zcomb/ui-settings.json` (`monitor` key) and
applies to interactive launches in that project. Use `--zcomb` or `--watch`
to override it for one launch. If the terminal launcher reports an error,
the previous setting stays in effect.

## How the bridge works

```text
.absoloop/tmp/monitor.json  ─┐
.absoloop/tmp/live.jsonl    ─┼─► absoloop_harness/zcomb.py ─► .absoloop/zcomb/state/
.absoloop/state.json        ─┘         │
                                       ▼
                              zcomb/monitor (Express + React)
                              http://localhost:3141
```

The bridge maps Absoloop phases to Kanban columns, synthesizes teammate cards
from spawn evidence in the activity feed, and keeps heartbeats fresh while the
mission is live. Stopping the Absoloop process (or `absoloop abort`) lets the
dashboard go stale naturally.

## Layout

```text
zcomb/
  monitor/           Express API + React dashboard
  setup.sh           Upstream-style local setup
  zcomb.sh           Upstream-style launcher
  ZCombinator-Flow.md
  examples/
```

Prefer bare `absoloop` (opens the UI by default) or `absoloop zcomb` over
calling `zcomb.sh` directly when you are inside an Absoloop mission — the CLI
owns PATH, port, and the telemetry bridge.

## License

Upstream license: MIT (see `LICENSE`). Original project:
https://github.com/BLERBZ/zcomb

Mission-loop context: [docs/mission-loop.md](../docs/mission-loop.md).
