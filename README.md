<p align="center">
  <img src="docs/assets/AbsoLoopOS.gif" alt="Absoloop" width="420" />
</p>

<h1 align="center">Absoloop</h1>

<p align="center">
  <strong>Synergetic Loops</strong><br/>
  Evidence wins. Budgets bind. The critic does not take your word.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/getting-started.md">Setup</a> ·
  <a href="#two-surfaces">Surfaces</a> ·
  <a href="#how-the-loop-closes">Mission loop</a> ·
  <a href="#multi-provider-harness">Harness</a> ·
  <a href="docs/">Docs</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<p align="center">
  <img alt="Python 3.9+" src="https://img.shields.io/badge/python-3.9%2B-00cde1?style=flat-square" />
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-28cd78?style=flat-square" />
  <img alt="Stdlib runtime" src="https://img.shields.io/badge/runtime-stdlib%20only-ffbe0f?style=flat-square" />
  <img alt="Providers" src="https://img.shields.io/badge/providers-Grok%20·%20Claude%20·%20Codex-ff195f?style=flat-square" />
  <a href="https://github.com/BLERBZ/absoloop/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/BLERBZ/absoloop/ci.yml?style=flat-square&label=CI" /></a>
</p>

---

## Synergetic Loops

**AbsoLoop** is *Synergetic Loops* — bounded cycles where builder, critic,
human, and local agent CLIs compound so the mission outcome is stronger than
any single agent alone.

It is an open-source orchestrator for **local agent CLIs**. You state an
objective; Absoloop runs a checkpointed repair loop until three things agree:

1. the **builder** claims done with evidence  
2. an independent **critic** finds no blocking issue  
3. **you** approve  

No cloud Absoloop service. No mystery SaaS. Your machine, your providers,
your ledger.

```text
 objective ──► /goal contract ──► builder iterates (thinking escalates)
                                      │
                     done? ──► integrity ──► critic ──► human gate
                                      │
                               delivery: git · local · out
```

## Why Absoloop

| Principle | What it means in practice |
|---|---|
| **Evidence-gated** | Narratives and “looks good” diffs are not acceptance. |
| **Adversarial critic** | A read-only reviewer tries to *disprove* the result. |
| **Mission budgets** | Limit iterations, time and spend. A [read-only final report](docs/mission-loop.md#budget-and-provider-stops) can add cost unless disabled. |
| **Provider-native** | Grok Build, Claude Code, and Codex keep their own auth, tools, and sessions. |
| **Two-layer teams** | Absoloop owns outer orchestration; each builder fans out with native Agent Teams / subagents. |
| **Observable** | ZComb Kanban UI opens by default on launch (terminal `watch` via `--watch` or the gear menu) + Markdown report. |
| **Stdlib-first** | Core CLI + runner: Python 3.9+, zero pip deps to install. |

<p align="center">
  <img src="docs/assets/absoloop-logo-pixel.png" alt="Absoloop pixel mark" width="280" />
</p>

## Two surfaces

Absoloop ships one CLI with two complementary workflows:

| Surface | When to use | Entry points |
|---|---|---|
| **Mission loop** | Long-running, checkpointed repair toward a `/goal` contract with a human gate | `absoloop "…"`, `status`, `watch`, `approve` / `reject`, `resume` / `extend` |
| **Multi-provider harness** | One-shot / race / council / cross-provider review in isolated git worktrees | `absoloop run`, `build`, `review`, `inspect`, `apply`, `cancel` |

Both preserve provider-native auth and tooling. The mission loop is the default
day-to-day path; the harness is for competitive or multi-agent one-shots.

## Quick start

**Requirements:** Python 3.9+ and at least one provider CLI (`claude`, `codex`,
and/or `grok`).

```bash
git clone https://github.com/BLERBZ/absoloop.git
cd absoloop
export PATH="$PWD/bin:$PATH"       # Windows: add absoloop\bin to User PATH

absoloop setup                     # guided wizard — PATH, providers, defaults
# or just:  absoloop               # first run offers the wizard automatically
```

The wizard walks you through five short steps, then can open Mission Briefing
in the same session. Re-run anytime with `absoloop setup --force`.

```bash
absoloop doctor                    # health check anytime
absoloop "Draft a business plan"   # start with a fresh workspace
absoloop --use-project "Make all tests pass"  # work directly on this repository
```

Each new mission gets a separate folder in `~/AbsoLoop-Missions/<loop_id>/`.
ZComb and `absoloop status` show the exact path. **Use existing project files**
or `--use-project` lets the agents work directly in the project, including
previous outputs. **Resume** and **Extend** keep the original mission's folder.
**Restart** clears the mission records and leaves the work folders intact.

The Mission Briefing opens as a two-step **Launch window** in the ZComb UI:
objective + project, then engine · model · delivery → **Launch mission**.
Prefer the terminal card? `absoloop --cli` keeps the classic flow
(**keys:** `Enter` launch · `o` objective · `e` engine · `m` model ·
`d` delivery · `w` workspace · `n` rename · `g` preview `/goal` · `q` abort ·
`-y` skip review).

```bash
absoloop status · watch · report   # see, stream, then open the report viewer
absoloop --watch                   # launch with the terminal watcher instead of the UI
absoloop zcomb                     # browser Kanban for a running mission
absoloop approve                   # accept at the human gate
absoloop reject "use the v2 API"   # steer the next iteration
absoloop resume · extend
absoloop abort                     # stop a live loop
absoloop restart                   # same as Restart in ZComb, clears mission history after confirmation
absoloop schedule add|tick|daemon  # cron / interval triggers (never auto-approves)
```

Runner exit codes: `0` completed · `3` awaiting your approval · `2` stopped safely.

Full walkthrough: [`docs/getting-started.md`](docs/getting-started.md).

## Multi-provider harness

Same UX, three first-class backends — isolated git worktrees, normalized
events, deterministic gates, cancelable runs:

```bash
absoloop run --provider grok "Fix the failing tests"
absoloop build --strategy race --providers grok,claude,codex "Implement #123"
absoloop review --implementer claude --reviewer codex "Harden this change"
absoloop inspect <run-id> · cancel <run-id> · apply <run-id>
```

| Strategy | Behavior |
|---|---|
| `single` | One provider, one worktree, gates, patch |
| `review` | Implementer works; another provider reviews read-only; fix pass; gates |
| `race` | Parallel implementers; gates rank; winner re-verified |
| `council` | Planner → parallel implementers → reviewer → integrator + gates |

Guides: [`docs/multi-provider.md`](docs/multi-provider.md) ·
architecture: [`docs/architecture/multi-provider-harness.md`](docs/architecture/multi-provider-harness.md) ·
config: [`absoloop.toml.example`](absoloop.toml.example).

## Shortcuts & Codex Micro

Keyboard, CLI, or a [Work Louder Codex Micro](https://worklouder.cc/codex-micro)
HID pad (defaults on F13–F24 so typing never collides):

```bash
absoloop shortcuts list · layout · listen
absoloop do status
absoloop shortcuts export --format input -o micro-input.md
```

Full guide: [`docs/shortcuts.md`](docs/shortcuts.md).

## How the loop closes

Deep dive: [`docs/mission-loop.md`](docs/mission-loop.md).

### `/goal` contract

Every mission gets a generated `.absoloop/goal.md`: objective classification
(tests / bugfix / feature / refactor / perf / docs), definition of done,
strategy ladder, and a **thinking escalation ladder** shared by the contract
and the runner.

```bash
absoloop goal · goal --regen · goal --check
```

### Skills — loopers-toolbox

Scaffolded projects receive mission skills in each engine’s native path
(`.claude/skills/`, `.codex/skills/`, `.grok/skills/`). Upstream sources include
[anthropics/skills](https://github.com/anthropics/skills),
[openai/skills](https://github.com/openai/skills),
[addyosmani/agent-skills](https://github.com/addyosmani/agent-skills),
[johnpapa/ai-ready](https://github.com/johnpapa/ai-ready),
[vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser), and
[LobeHub game-development](https://lobehub.com/skills/haniakrim21-everything-claude-code-game-development).
See `templates/skills/toolbox.json`.

### Delivery

| Mode | Result |
|---|---|
| `local` | Changes stay unstaged (default) |
| `git` | Commit to `absoloop/<loop_id>` in the selected workspace |
| `out` | Export files + report to `~/absoloop/out/<loop_id>/` |

### Observability

```bash
absoloop watch     # live terminal dashboard (phase, budgets, activity feed)
absoloop status    # snapshot + exact next command
absoloop report    # regenerates report.md + opens lite infographic viewer
                   #   --terminal · --no-open · --md-only
```

#### ZComb Kanban UI (default monitor)

Browser dashboard with agent cards, Kanban board, and activity feed — vendored
from [ZComb](https://github.com/BLERBZ/zcomb). Requires **Node.js 18+**.
Bare `absoloop` / `absoloop new` opens it automatically on launch — no extra
flag or command needed.

```bash
absoloop                               # briefing/launch — ZComb UI opens by default
absoloop --use-project "Make all tests pass"  # work on this repository
absoloop zcomb -C ./my-mission         # dashboard only (monitor a running mission)
absoloop --watch                       # prefer the classic terminal watcher instead
```

On launch, opens [http://localhost:3141](http://localhost:3141) and bridges
`.absoloop/tmp/monitor.json` + `live.jsonl` into `.absoloop/zcomb/state/`.
Use `absoloop zcomb` anytime to open the dashboard without starting a mission.
On an idle board, enter the **Mission objective** above the task board, choose
**Review mission**, then confirm **Launch mission** to run in the displayed project.
After a loop completes, fails or is blocked, **New mission objective** starts
a separate mission in the same project and archives the previous loop.
**Resume** and **Extend** continue the existing mission.

**Switching monitors:** the gear menu in the UI has a **Monitor** setting —
picking *Watcher (CLI)* opens `absoloop watch` in a new terminal and makes the
watcher the default for this project (persisted in
`.absoloop/zcomb/ui-settings.json`) until you switch back. `--zcomb` still
forces the UI for a single launch; `--watch` does the same for the watcher.
Details: [`zcomb/README.md`](zcomb/README.md) · [`docs/mission-loop.md`](docs/mission-loop.md).

Telemetry lives under `.absoloop/tmp/` while running; the ledger and
`report.md` are the durable story of the mission.

## Repo layout

```text
bin/absoloop                 Public CLI (mission briefing + harness entry)
bin/absoloop_logo.py         Terminal infinity mark
absoloop_harness/            Multi-provider harness, briefing UX, report viewer,
                             shortcuts, schedules, ZComb bridge
zcomb/                       Default Kanban UI (vendored from BLERBZ/zcomb)
templates/absoloop-run       Reference loop runner (copied into projects)
templates/skills/            Loopers-toolbox skill pack
tests/                       Characterization + harness suites
docs/                        Guides, architecture, brand assets
.github/                     CI, issue/PR templates
```

## Documentation

| Doc | Contents |
|---|---|
| [`docs/getting-started.md`](docs/getting-started.md) | Wizard, PATH, providers, first mission |
| [`docs/mission-loop.md`](docs/mission-loop.md) | Briefing, `/goal`, skills, delivery, watch/report, ZComb |
| [`docs/multi-provider.md`](docs/multi-provider.md) | Harness user guide |
| [`docs/architecture/multi-provider-harness.md`](docs/architecture/multi-provider-harness.md) | Adapter contract, events, security |
| [`docs/schedule.md`](docs/schedule.md) | Cron / interval mission triggers |
| [`docs/shortcuts.md`](docs/shortcuts.md) | Keyboard + Codex Micro |
| [`docs/assets/BRAND.md`](docs/assets/BRAND.md) | Logos and palette |

Index: [`docs/README.md`](docs/README.md).

## Contributing

Absoloop is built for people who want **Synergetic Loops** — honest,
compounding cycles with receipts. Patches welcome.

1. Read [`CONTRIBUTING.md`](CONTRIBUTING.md)  
2. Keep `bin/` + `templates/absoloop-run` **stdlib-only**  
3. Do not weaken integrity → critic → human gate  
4. Run `python3 -m unittest discover -s tests` before you push  

```bash
git clone https://github.com/BLERBZ/absoloop.git
cd absoloop && export ABSOLOOP_HOME="$PWD"
python3 -m unittest discover -s tests -v
```

Community standards: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) ·
security reports: [`SECURITY.md`](SECURITY.md).

### Good first issues

- Docs clarifications and examples  
- Characterization tests for edge cases you’ve hit  
- Provider adapter hardening (probe / resume / cancel)  
- Report viewer and Mission Briefing UX polish  
- Shortcut catalog / Micro layout improvements  

## GitHub profile setup

A ready-to-publish org/profile README lives in
[`docs/github-profile/`](docs/github-profile/) — logos included, with
install steps for a `BLERBZ/.github` profile repo (or a personal
`username/username` profile).

## License

[MIT](LICENSE) © BLERBZ and Absoloop contributors.

Brand marks under [`docs/assets/`](docs/assets/) — see
[`docs/assets/BRAND.md`](docs/assets/BRAND.md).
