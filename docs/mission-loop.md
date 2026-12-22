# Mission loop — deep dive

Companion to the [README](../README.md). Absoloop’s motto is **Synergetic
Loops**: builder, critic, human, and provider CLIs compound inside a bounded
mission until evidence and approval agree. This is the long-form contract for
how that mission runs end-to-end.

## Flow

```text
objective ──► /goal contract ──► iterate: builder works, reports done?
                                      │ (escalating thinking depth)
                                      ▼
                     done ──► integrity ► critic ► human gate
                                      ▼
                            delivery (git / local / out)
```

| Guarantee | Meaning |
|---|---|
| **Evidence-gated** | A “done” claim counts only when it survives the independent critic’s inspection of the working tree and your approval. |
| **Adversarial acceptance** | The critic tries to disprove the result; weakened tests are an automatic rejection. |
| **Bounded** | Hard caps on iterations, wall clock, and dollars, with checkpointed state you can resume or extend. |
| **Engine-agnostic** | The same mission runs under `claude`, `codex`, or `grok`. |
| **Two-layer teams** | Absoloop spawns the builder/critic CLI; that process fans out with native Agent Teams / subagents when workstreams are independent. |
| **Observable** | Console stream + `.absoloop/tmp/monitor.json` + `live.jsonl`, rendered by the ZComb Kanban (default) or `absoloop watch`. |

## Mission Briefing

```bash
absoloop "Make all tests pass"     # objective-first; review in the browser; Launch
absoloop                           # opens the Launch window; fill in the objective there
absoloop . -o "Fix the crash"      # adopt cwd with the same briefing
absoloop my-mission -o "…" -y      # skip review, lock in and launch
absoloop "…" --no-start            # scaffold only
absoloop --cli                     # classic terminal briefing card instead
```

Bare `absoloop` opens the **Launch window** in the ZComb UI — a two-step
Mission Briefing in the browser:

1. **Mission** — objective (one sentence) + project (`.` adopts the current
   directory, a name creates a folder). Mission profile chips update live.
2. **Launch** — engine (PATH-available marked), model, delivery, budgets →
   **Launch mission**.

The CLI waits in the terminal while you review; cancelling in the browser (or
`Ctrl-C` in the terminal) scrubs the mission. The classic terminal card is
still there via `--cli` (also used automatically with `--watch`, without
Node.js, or when the gear-menu monitor preference is the terminal watcher).

Terminal card keys: `Enter` launch · `o` objective · `e` engine · `m` model ·
`d` delivery · `n` rename · `g` preview `/goal` · `q` abort.

The briefing defaults each engine to its best available model (`best` for
Claude, `gpt-5.6-sol` for Codex, `grok-build-0.1` for Grok). Change it with
`m` before launch, or pass `--model`.

Scaffold writes scripts + `.absoloop/` config, initializes git when needed,
and generates the `/goal` contract at `.absoloop/goal.md`.

```bash
./scripts/absoloop-run --engine claude --model best
./scripts/absoloop-run --engine codex --model gpt-5.6-sol
./scripts/absoloop-run --engine grok
python scripts/absoloop-run --engine claude   # Windows
```

Exit codes: `0` completed · `3` awaiting approval · `2` stopped safely.

When a mission stops (especially **awaiting approval**), Absoloop plays a short
**chime** and a desktop banner when the OS supports it — so you notice even if
the terminal is buried. Silence with `ABSOLOOP_CHIME=0`.

### Two-layer agent teams (mission)

| Layer | Owner | What spawns |
|---|---|---|
| Outer | Absoloop mission loop | Builder process, then critic process (same engine) |
| Inner | **Builder** (team lead) | Claude Agent Teams via Task tool (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`, `--teammate-mode in-process`), Codex subagents, Grok `spawn_subagent` |

The Builder is explicitly the team lead: multi-file / larger builds must spawn
teammates first and coordinate; solo only true one-file fixes. Critic stays
evidence-first (no team fan-out). Skills install into `.claude/skills/`,
`.codex/skills/`, and `.grok/skills/`.

After upgrading Absoloop, re-enter the project (or run the loop again) so
`scripts/absoloop-run` syncs — stale runners keep the old soft prompt.

## Lifecycle commands

```bash
absoloop status
absoloop watch
absoloop report              # Markdown + lite HTML viewer
absoloop approve
absoloop reject "guidance"
absoloop resume
absoloop extend              # follow-on run with fresh budgets (alias: resume --extend)
absoloop abort               # stop a live loop
absoloop restart             # factory reset: wipe runs/objectives (asks first)
absoloop schedule …          # cron / interval triggers (see docs/schedule.md)
```

## The `/goal` contract

Generated from the objective classification (tests / bugfix / feature /
refactor / perf / docs). Embedded in every iteration prompt.

Long-thinking loops use `thinking_ladder` in `.absoloop/runtime.json`:

- **Claude** escalates `think → think hard → think harder → ultrathink` and
  exports `MAX_THINKING_TOKENS` from the rung’s `claude_thinking_tokens`.
- **Codex** escalates `model_reasoning_effort` (never below configured floor).
- Each rung’s `budget_scale` widens per-run wall-clock and cost caps.
- Bugfix / perf missions start one rung up.

```bash
absoloop goal
absoloop goal --regen
absoloop goal --check
```

## Skills — loopers-toolbox

Installed into each engine’s native skill path from `templates/skills/` per
`toolbox.json`:

| skill | engines | upstream |
|---|---|---|
| `skill-creator` | claude, codex, grok | [anthropics/skills](https://github.com/anthropics/skills) |
| `ai-ready` | claude, codex, grok | [johnpapa/ai-ready](https://github.com/johnpapa/ai-ready) |
| `tdd` | claude, codex, grok | [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) |
| `agent-browser` | claude, codex, grok | [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser) |
| `mcp-builder` | claude, codex, grok | [anthropics/skills](https://github.com/anthropics/skills) |
| `frontend-design` | claude, codex, grok | [anthropics/skills](https://github.com/anthropics/skills) |
| `game-development` | claude, codex, grok | [LobeHub game-development](https://lobehub.com/skills/haniakrim21-everything-claude-code-game-development) |
| `ai-game-art-pipeline` | claude, codex, grok | runtime game-art pipeline (provider-neutral) |
| `claude-api` | claude | [anthropics/skills](https://github.com/anthropics/skills) |
| `cli-creator` | codex | [openai/skills](https://github.com/openai/skills) |

Skills are authorized infrastructure in the `/goal` contract; the critic
audits them like any artifact. They persist across `absoloop extend`.

## Delivery

| mode | result |
|---|---|
| `git` | commit to `absoloop/<loop_id>` |
| `local` | leave working tree unstaged |
| `out` | export to `~/absoloop/out/<loop_id>/` |

Re-run with `python scripts/absoloop-run --deliver-only` (also used by
`absoloop approve`).

## Monitoring & reports

While running, every tool call / command / message streams to the console
(respects `NO_COLOR`) and into:

| File | Role |
|---|---|
| `monitor.json` | Phase, iteration, spend, thinking, pid + heartbeat |
| `live.jsonl` | Append-only activity feed |
| `ledger.jsonl` | Durable event history for the mission |
| `state.json` | Checkpointed loop status (resume / extend / abort) |

```bash
absoloop watch --once
absoloop report --terminal
absoloop zcomb              # browser Kanban UI (Node.js 18+)
```

Bare `absoloop` / `absoloop new` runs the Mission Briefing / launch and opens
the vendored [ZComb](https://github.com/BLERBZ/zcomb) dashboard by default
(no extra flag needed). `absoloop zcomb` opens that dashboard alone (no new
mission). Both bridge `monitor.json` + `live.jsonl` into
`.absoloop/zcomb/state/` at `http://localhost:3141`.

Prefer the classic terminal watcher? Launch with `absoloop --watch` (opens
`absoloop watch` in a new terminal instead of the browser UI), or use the
gear menu in the ZComb dashboard — its **Monitor** setting switches to the
Watcher, which opens a terminal running `absoloop watch` and stays the
default for this project until switched back. The preference persists in
`.absoloop/zcomb/ui-settings.json`.

Full agent event streams persist as
`iteration-NNNN-agent-result.stream.jsonl` / `.events.jsonl`.
`absoloop report` regenerates `.absoloop/report.md` and opens
`.absoloop/report.html`.

### Budget and provider stops

If the budget runs out before the builder returns a readable summary, the
runner makes one read-only report attempt for that iteration. **This can add
time and cost beyond the mission budget.** Set `"report_beyond_budget": false`
in `.absoloop/runtime.json` to disable it.

The reporter uses the critic's time and usage settings. Codex and Grok can
report estimated costs. The runner counts the pass in total spend and keeps
the mission at `BUDGET_EXHAUSTED`. Resuming without another builder iteration
does not repeat the pass, even if it failed.

If Claude returns HTTP 429 during a build or review, the runner saves a
`BLOCKED` checkpoint with reason `provider_rate_limit`. Run `absoloop resume`
after the limit resets or choose another available engine with
`absoloop resume --engine codex`. ZComb uses local extension suggestions
after either kind of stop to avoid another provider call.

## On-disk layout (mission)

```text
.absoloop/
  goal.md                 # /goal contract
  runtime.json            # budgets, engine, thinking_ladder, delivery
  state.json              # checkpointed status
  ledger.jsonl            # durable event log
  report.md / report.html # regenerated by `absoloop report`
  schemas/                # agent-result schema
  tmp/                    # live telemetry (gitignored)
    monitor.json
    live.jsonl
  zcomb/state/            # Kanban bridge (default monitor; also `absoloop zcomb`)
scripts/absoloop-run      # synced copy of templates/absoloop-run
```

## Development notes

- Thinking ladder + goal contract generators live in `bin/absoloop`
  (`build_thinking_ladder`, `generate_goal_markdown`, `validate_goal_config`).
- The runner only *consumes* `runtime.json.thinking_ladder`.
- Acceptance order is fixed in `templates/absoloop-run` → `final_acceptance`:
  integrity → critic → human gate. Do not reorder or weaken those steps.
- Re-adoption (`absoloop <path>`) refreshes missing scripts; or re-copy
  `templates/absoloop-run` over `scripts/absoloop-run`.
