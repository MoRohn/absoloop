import express from 'express';
import { spawn } from 'child_process';
import {
  readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync,
} from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.ZCOMB_PORT || process.env.PORT || 3141);

/**
 * Dashboard API version, reported via /api/health. The Absoloop launcher
 * replaces (rather than retargets) running servers that report an older
 * version, so UI builds never talk to a server missing newer endpoints.
 * Bump whenever the REST surface changes (e.g. new endpoints like /api/monitor).
 */
const API_VERSION = 6;

/** Mutable binding — retargetable when a new Absoloop run/project activates. */
let STATE_DIR = resolve(
  process.env.ZCOMB_STATE_DIR || join(__dirname, 'state')
);
let PROJECT_ROOT = process.env.ZCOMB_PROJECT
  ? resolve(process.env.ZCOMB_PROJECT)
  : resolve(STATE_DIR, '../../..');

const ALLOWED_ACTIONS = new Set(['approve', 'resume', 'extend', 'report', 'abort', 'restart']);

app.use(express.json());
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function localDashboard(req) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    && ['localhost', '127.0.0.1', '[::1]'].includes(req.hostname)
    && (!req.headers.origin || req.headers.origin === `http://${req.headers.host}`);
}

// Serve static files from the built React app
app.use(express.static(join(__dirname, 'dist')));

// Helper to read state files safely
function readStateFile(filename) {
  return readJsonFile(join(STATE_DIR, filename));
}

function readJsonFile(filepath) {
  if (!existsSync(filepath)) return null;
  try {
    return JSON.parse(readFileSync(filepath, 'utf-8'));
  } catch {
    return null;
  }
}

function writeStateFile(filename, payload) {
  mkdirSync(STATE_DIR, { recursive: true });
  const filepath = join(STATE_DIR, filename);
  writeFileSync(filepath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
}

function readActivityLog() {
  const filepath = join(STATE_DIR, 'activity.jsonl');
  if (!existsSync(filepath)) return [];
  try {
    const content = readFileSync(filepath, 'utf-8').trim();
    if (!content) return [];
    return content.split('\n').filter(Boolean).map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

/** Project root for CLI actions */
function resolveProjectRoot() {
  return PROJECT_ROOT;
}

function resolveAbsoloopBin() {
  const home = process.env.ABSOLOOP_HOME;
  if (home) {
    const script = join(home, 'bin', 'absoloop');
    if (existsSync(script)) return script;
  }
  const sibling = resolve(__dirname, '../../bin/absoloop');
  if (existsSync(sibling)) return sibling;
  return 'absoloop';
}

function resolveAbsoloopHome() {
  const home = process.env.ABSOLOOP_HOME;
  if (home && existsSync(home)) return resolve(home);
  return resolve(__dirname, '../..');
}

/**
 * Persist a restart marker + optimistic awaiting Kanban state so the UI
 * flips to STARTING immediately — before the CLI finishes rewriting
 * state.json / loop_id (which can take several seconds).
 */
function markDashboardRestarting(action, note = '') {
  const project = resolveProjectRoot();
  const metrics = readStateFile('metrics.json') || {
    completionPct: 0,
    errorRate: 0,
    tasksPerHour: 0,
    phases: [],
  };
  const prevLoop = String(metrics.loopId || '').trim();
  const nowIso = new Date().toISOString();
  const marker = {
    ts: Date.now() / 1000,
    action: String(action || ''),
    previousLoopId: prevLoop,
    note: String(note || '').slice(0, 500),
  };

  try {
    const markerDir = join(project, '.absoloop', 'zcomb');
    mkdirSync(markerDir, { recursive: true });
    writeFileSync(
      join(markerDir, 'restarting.json'),
      `${JSON.stringify(marker, null, 2)}\n`,
      'utf-8',
    );
  } catch (err) {
    console.warn('  warn: could not write restart marker:', err?.message || err);
  }

  const nextMetrics = {
    ...metrics,
    awaitingRun: true,
    live: false,
    awaitingApproval: false,
    status: 'STARTING',
    runKey: `${prevLoop || 'run'}:restarting`,
    startedAt: null,
    endedAt: null,
    completionPct: 0,
    tasksPerHour: 0,
    displayedObjective: note
      ? String(note).trim()
      : (metrics.displayedObjective || metrics.objective || ''),
  };
  writeStateFile('metrics.json', nextMetrics);
  writeStateFile('run-results.json', { available: false });
  writeStateFile('tasks.json', {
    tasks: [{
      id: 'task-waiting',
      title: 'Waiting for new Absoloop run to start',
      status: 'inbox',
      assignee: null,
      priority: 'high',
      dependencies: [],
      phase: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
      description: note
        ? `Extend starting — ${String(note).trim().slice(0, 160)}`
        : `Refreshing after ${action}…`,
    }],
  });
  writeStateFile('risk-analysis.json', {
    summary: `Restarting via ${action}`
      + (prevLoop ? ` · prior ${prevLoop}` : '')
      + (note ? ` · ${String(note).trim().slice(0, 80)}` : ''),
    iteration: 0,
    maxIterations: metrics.maxIterations || 0,
    costUsd: 0,
    tokensTotal: 0,
  });

  // Kick an immediate bridge sync so files stay coherent (best-effort).
  try {
    const home = resolveAbsoloopHome();
    spawn(
      process.env.PYTHON || 'python3',
      ['-c',
        'from pathlib import Path; from absoloop_harness.zcomb import sync_state; '
        + `sync_state(Path(${JSON.stringify(project)}))`],
      {
        cwd: home,
        env: process.env,
        detached: true,
        stdio: 'ignore',
      },
    ).unref();
  } catch {
    // ignore — optimistic files above already cover the first polls
  }

  return marker;
}

/** Next-loop engine/model from runtime.json (ZComb gear Save). */
function loopEngineArgs() {
  const project = resolveProjectRoot();
  try {
    const runtimePath = join(project, '.absoloop', 'runtime.json');
    if (!existsSync(runtimePath)) return [];
    const runtime = JSON.parse(readFileSync(runtimePath, 'utf-8'));
    const args = [];
    if (runtime?.engine) args.push('--engine', String(runtime.engine));
    if (runtime?.model) args.push('--model', String(runtime.model));
    return args;
  } catch {
    return [];
  }
}

/** Read gear-menu catalog + prefs (live Python; independent of metrics.json). */
function loadLoopSettings() {
  const project = resolveProjectRoot();
  const home = resolveAbsoloopHome();
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.env.PYTHON || 'python3',
      ['-c',
        'import json\n'
        + 'from pathlib import Path\n'
        + 'from absoloop_harness.zcomb import load_loop_settings\n'
        + `print(json.dumps(load_loop_settings(Path(${JSON.stringify(project)}))))\n`],
      {
        cwd: home,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('load settings timed out'));
    }, 30_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const line = stdout.trim().split('\n').filter(Boolean).pop() || '{}';
        const result = JSON.parse(line);
        if (code !== 0 && result.ok !== true) {
          reject(new Error(result.error || stderr.trim() || `exit ${code}`));
          return;
        }
        resolvePromise(result);
      } catch (err) {
        reject(new Error(stderr.trim() || err?.message || 'invalid settings response'));
      }
    });
  });
}

/**
 * Persist gear-menu settings via the Python bridge.
 * Updates runtime.json for the next loop only — does not stop a live runner.
 */
function saveLoopSettings({ theme, engine, model } = {}) {
  const project = resolveProjectRoot();
  const home = resolveAbsoloopHome();
  const payload = JSON.stringify({
    theme: theme || '',
    engine: engine || '',
    model: model || '',
  });
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.env.PYTHON || 'python3',
      ['-c',
        'import json, sys\n'
        + 'from pathlib import Path\n'
        + 'from absoloop_harness.zcomb import save_loop_settings\n'
        + `project = Path(${JSON.stringify(project)})\n`
        + `body = json.loads(${JSON.stringify(payload)})\n`
        + 'result = save_loop_settings(\n'
        + '    project,\n'
        + '    engine=str(body.get("engine") or ""),\n'
        + '    model=str(body.get("model") or ""),\n'
        + '    theme=str(body.get("theme") or ""),\n'
        + ')\n'
        + 'print(json.dumps(result))\n'],
      {
        cwd: home,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('save settings timed out'));
    }, 30_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const line = stdout.trim().split('\n').filter(Boolean).pop() || '{}';
        const result = JSON.parse(line);
        if (code !== 0 && result.ok !== true) {
          reject(new Error(result.error || stderr.trim() || `exit ${code}`));
          return;
        }
        resolvePromise(result);
      } catch (err) {
        reject(new Error(stderr.trim() || err?.message || 'invalid settings response'));
      }
    });
  });
}

/**
 * Gear-menu monitor switch via the Python bridge. Persists the preference
 * ('zcomb' | 'watch'); switching to 'watch' also opens a terminal window
 * running `absoloop watch -C <project>`.
 */
function switchMonitor(monitor) {
  const project = resolveProjectRoot();
  const home = resolveAbsoloopHome();
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.env.PYTHON || 'python3',
      ['-c',
        'import json\n'
        + 'from pathlib import Path\n'
        + 'from absoloop_harness.zcomb import switch_monitor\n'
        + `project = Path(${JSON.stringify(project)})\n`
        + `print(json.dumps(switch_monitor(project, ${JSON.stringify(monitor)})))\n`],
      {
        cwd: home,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('monitor switch timed out'));
    }, 30_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const line = stdout.trim().split('\n').filter(Boolean).pop() || '{}';
        const result = JSON.parse(line);
        if (code !== 0 && result.ok !== true) {
          reject(new Error(result.error || stderr.trim() || `exit ${code}`));
          return;
        }
        resolvePromise(result);
      } catch (err) {
        reject(new Error(stderr.trim() || err?.message || 'invalid monitor response'));
      }
    });
  });
}

/**
 * Run an Absoloop CLI action against the bridged project.
 * Resume/extend are detached (long-running loop); approve/report/abort wait.
 */
function runAbsoloopAction(action, extraArgs = []) {
  const project = resolveProjectRoot();
  const bin = resolveAbsoloopBin();
  const args = [action, '-C', project, ...extraArgs];
  // Use the launcher's interpreter for bundled scripts, including on Windows.
  const command = bin === 'absoloop' ? bin : (process.env.ZCOMB_PYTHON || process.env.PYTHON || 'python3');
  if (bin !== 'absoloop') args.unshift(bin);
  const detached = action === 'resume' || action === 'extend';

  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: project,
      env: process.env,
      detached,
      stdio: detached ? 'ignore' : ['ignore', 'pipe', 'pipe'],
    });

    if (detached) {
      child.unref();
      resolvePromise({
        ok: true,
        action,
        project,
        detached: true,
        pid: child.pid,
        message: `Started absoloop ${action} (pid ${child.pid})`,
        restarting: true,
      });
      return;
    }

    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`absoloop ${action} timed out after 120s`));
    }, 120_000);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const out = stdout.trim();
      const err = stderr.trim();
      // Prefer the CLI's human line (e.g. "already APPROVED") over a generic
      // "completed" so the Kanban flash matches what actually happened.
      const cliLine = (code === 0 ? out : err || out)
        .split('\n')
        .map((line) => line.trim())
        .find(Boolean);
      resolvePromise({
        ok: code === 0,
        action,
        project,
        detached: false,
        code: code ?? 1,
        stdout: out,
        stderr: err,
        message: cliLine
          || (code === 0
            ? `absoloop ${action} completed`
            : `absoloop ${action} exited ${code}`),
      });
    });
  });
}

/** Best-effort bridge sync so Kanban metrics match state.json after actions. */
function syncDashboardBridge() {
  const project = resolveProjectRoot();
  try {
    const home = resolveAbsoloopHome();
    const child = spawn(
      process.env.PYTHON || 'python3',
      ['-c',
        'from pathlib import Path; from absoloop_harness.zcomb import sync_state; '
        + `sync_state(Path(${JSON.stringify(project)}))`],
      {
        cwd: home,
        env: process.env,
        stdio: 'ignore',
      },
    );
    child.on('error', () => {});
  } catch {
    // ignore — approve CLI also syncs; poller will catch up
  }
}

// API: Get all state in one call
app.get('/api/state', (_req, res) => {
  const metrics = readStateFile('metrics.json');
  if (metrics) {
    metrics.projectPath = PROJECT_ROOT;
    // A detached bridge from an older install may still be refreshing files.
    metrics.resetId ??= readJsonFile(join(PROJECT_ROOT, '.absoloop', 'restart.json'))?.id || '';
    if (metrics.newMission) metrics.newMission.resetId = metrics.resetId;
  }
  if (metrics?.newMission && !matchesLaunchState(PROJECT_ROOT, metrics.newMission)) {
    // The runner may have checkpointed before the next bridge refresh.
    metrics.newMission = null;
  }
  res.json({
    agents: readStateFile('agents.json') || { agents: [] },
    tasks: readStateFile('tasks.json') || { tasks: [] },
    metrics: metrics || { completionPct: 0, errorRate: 0, tasksPerHour: 0, phases: [] },
    activity: readActivityLog().slice(-200),  // Last 200 entries
    riskAnalysis: readStateFile('risk-analysis.json') || null,
    runResults: readStateFile('run-results.json') || { available: false },
    timestamp: new Date().toISOString(),
    project: PROJECT_ROOT,
    stateDir: STATE_DIR,
  });
});

// API: Get individual state files
app.get('/api/agents', (_req, res) => {
  res.json(readStateFile('agents.json') || { agents: [] });
});

app.get('/api/tasks', (_req, res) => {
  res.json(readStateFile('tasks.json') || { tasks: [] });
});

app.get('/api/activity', (_req, res) => {
  res.json(readActivityLog().slice(-500));
});

app.get('/api/metrics', (_req, res) => {
  res.json(readStateFile('metrics.json') || {});
});

// Health for launcher readiness probes
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    apiVersion: API_VERSION,
    stateDir: STATE_DIR,
    project: resolveProjectRoot(),
    port: PORT,
  });
});

/**
 * Point this dashboard at a different Absoloop project / state directory.
 * Called when `absoloop --zcomb` activates a new run while the UI is already up.
 */
app.post('/api/retarget', (req, res) => {
  const project = typeof req.body?.project === 'string' ? req.body.project.trim() : '';
  const stateDir = typeof req.body?.stateDir === 'string' ? req.body.stateDir.trim() : '';
  if (!project) {
    res.status(400).json({ ok: false, error: 'project path required' });
    return;
  }
  const nextProject = resolve(project);
  if (!existsSync(nextProject)) {
    res.status(400).json({ ok: false, error: `project not found: ${nextProject}` });
    return;
  }
  const nextState = stateDir
    ? resolve(stateDir)
    : resolve(nextProject, '.absoloop', 'zcomb', 'state');
  try {
    mkdirSync(nextState, { recursive: true });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err?.message || String(err),
    });
    return;
  }
  PROJECT_ROOT = nextProject;
  STATE_DIR = nextState;
  process.env.ZCOMB_PROJECT = nextProject;
  process.env.ZCOMB_STATE_DIR = nextState;

  // Fresh Kanban session baseline — hide archives that already exist on disk.
  try {
    const runsDir = join(nextProject, '.absoloop', 'runs');
    const baseline = [];
    if (existsSync(runsDir)) {
      for (const name of readdirSync(runsDir)) {
        if (existsSync(join(runsDir, name, 'state.json'))) baseline.push(name);
      }
    }
    const sessionDir = join(nextProject, '.absoloop', 'zcomb');
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      join(sessionDir, 'kanban-session.json'),
      `${JSON.stringify({
        startedAt: Date.now() / 1000,
        baselineArchiveIds: baseline.sort(),
      }, null, 2)}\n`,
      'utf-8',
    );
  } catch (err) {
    console.warn('  warn: could not reset kanban session:', err?.message || err);
  }

  console.log(`  retargeted → project ${nextProject}`);
  console.log(`               state ${nextState}`);
  res.json({
    ok: true,
    project: PROJECT_ROOT,
    stateDir: STATE_DIR,
    message: 'Dashboard retargeted to new project/run',
  });
});

/** Gear menu catalog + current prefs (does not rely on metrics.json). */
app.get('/api/settings', async (_req, res) => {
  const project = resolveProjectRoot();
  if (!existsSync(join(project, '.absoloop'))) {
    res.status(400).json({
      ok: false,
      error: `No .absoloop/ under ${project} — not an Absoloop project`,
    });
    return;
  }
  try {
    const result = await loadLoopSettings();
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err?.message || String(err),
    });
  }
});

/**
 * Gear menu Save — theme + engine + model for the next loop.
 * Does not interrupt a live Absoloop process.
 */
app.post('/api/settings', async (req, res) => {
  const project = resolveProjectRoot();
  if (!existsSync(join(project, '.absoloop'))) {
    res.status(400).json({
      ok: false,
      error: `No .absoloop/ under ${project} — not an Absoloop project`,
    });
    return;
  }
  const theme = typeof req.body?.theme === 'string' ? req.body.theme.trim() : '';
  const engine = typeof req.body?.engine === 'string' ? req.body.engine.trim() : '';
  const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  try {
    const result = await saveLoopSettings({ theme, engine, model });
    if (result.ok) {
      // Refresh metrics so the gear menu reflects saved prefs immediately.
      syncDashboardBridge();
      const metrics = readStateFile('metrics.json') || {};
      if (result.settings) {
        metrics.settings = result.settings;
        writeStateFile('metrics.json', metrics);
      }
    }
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err?.message || String(err),
    });
  }
});

/**
 * Gear menu monitor switch — ZComb UI (default) or the terminal Watcher.
 * Switching to 'watch' opens `absoloop watch` in a new terminal window.
 */
app.post('/api/monitor', async (req, res) => {
  const project = resolveProjectRoot();
  if (!existsSync(join(project, '.absoloop'))) {
    res.status(400).json({
      ok: false,
      error: `No .absoloop/ under ${project} — not an Absoloop project`,
    });
    return;
  }
  const monitor = typeof req.body?.monitor === 'string'
    ? req.body.monitor.trim().toLowerCase()
    : '';
  if (monitor !== 'zcomb' && monitor !== 'watch') {
    res.status(400).json({
      ok: false,
      error: `Unknown monitor '${monitor}'. Allowed: zcomb, watch`,
    });
    return;
  }
  try {
    const result = await switchMonitor(monitor);
    if (result.ok) {
      // Refresh bridged metrics so settings.monitor is current on next poll.
      syncDashboardBridge();
    }
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err?.message || String(err),
    });
  }
});

/**
 * Web Mission Briefing (Launch modal) handshake.
 *
 * The Absoloop CLI writes `launch.json` (status: pending) into the state
 * dir and touches `launch-heartbeat.json` while it waits. The UI polls
 * GET /api/launch, renders the Launch modal, and POSTs the submission
 * (or a cancel); the CLI picks it up and starts the loop.
 */
const LAUNCH_HEARTBEAT_STALE_MS = 15_000;

function readLaunchState() {
  const launch = readStateFile('launch.json');
  if (!launch || typeof launch !== 'object') return { status: 'none' };
  if (launch.status === 'pending') {
    // A killed CLI must not leave a zombie modal — require a fresh heartbeat.
    const beat = readStateFile('launch-heartbeat.json');
    const beatMs = Number(beat?.ts || 0) * 1000;
    if (!beatMs || Date.now() - beatMs > LAUNCH_HEARTBEAT_STALE_MS) {
      return { ...launch, status: 'stale' };
    }
  }
  return launch;
}

app.get('/api/launch', (_req, res) => {
  res.json(readLaunchState());
});

// A dashboard opened without a waiting CLI owns the launch itself. The
// browser may confirm the bridged directory, never choose a different cwd.
const starting = new Set();
const resetting = new Set();
const preparing = new Set();

function matchesLaunchState(project, draft) {
  const root = join(project, '.absoloop');
  const statePath = join(root, 'state.json');
  if (existsSync(join(root, 'zcomb', 'restarting.json'))) return false;
  if (!draft.previousLoopId) {
    return !existsSync(statePath) && !existsSync(join(root, 'tmp', 'monitor.json'));
  }
  const runtime = readJsonFile(join(root, 'runtime.json'));
  const state = readJsonFile(statePath);
  return runtime?.loop_id === draft.previousLoopId
    && ['COMPLETED', 'FAILED', 'BLOCKED', 'BUDGET_EXHAUSTED', 'STOPPED', 'REJECTED']
      .includes(String(state?.status || '').toUpperCase());
}

function startMission(req, res, submission) {
  const project = resolveProjectRoot();
  const absDir = join(project, '.absoloop');
  const statePath = join(absDir, 'state.json');
  const metricsPath = join(STATE_DIR, 'metrics.json');
  const metrics = readStateFile('metrics.json');
  const draft = metrics?.newMission;
  const { objective, engine, model, delivery, projectName } = submission;
  if (!localDashboard(req)) {
    return res.status(403).json({ ok: false, error: 'Launch from the local Kanban dashboard.' });
  }
  if (!draft || draft.projectPath !== project || req.body.projectPath !== project
      || projectName !== '.' || metrics.live || metrics.awaitingApproval
      || req.body.previousLoopId !== draft.previousLoopId
      || (req.body.resetId || '') !== (readJsonFile(join(absDir, 'restart.json'))?.id || '')
      || starting.has(project) || !matchesLaunchState(project, draft)) {
    return res.status(409).json({ ok: false, error: 'The project or run changed. Refresh the board before launching.' });
  }
  if (!draft.engines.some(e => e.id === engine && e.available)
      || !draft.deliveries.some(d => d.id === delivery)
      || objective.includes('\0') || model.includes('\0') || model.startsWith('-')) {
    return res.status(400).json({ ok: false, error: 'Check the objective, installed engine, model and delivery.' });
  }

  // Use the normal scaffold + runner with non-interactive stdio. Keep user
  // input in separate option values, including objectives beginning with "-".
  const args = [resolveAbsoloopBin(), '.', '--yes', `--objective=${objective}`,
    `--engine=${engine}`, `--model=${model}`, `--deliver=${delivery}`];
  if (submission.useProject) args.push('--use-project');
  if (draft.previousLoopId) args.push(`--new-after=${draft.previousLoopId}`);
  let child;
  try {
    child = spawn(process.env.ZCOMB_PYTHON || process.env.PYTHON || 'python3', args, {
      cwd: project, detached: true, stdio: ['ignore', 'ignore', 'pipe'],
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
  starting.add(project);
  preparing.add(project);
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-1000); });

  // A successful spawn alone does not mean the runner accepted the mission.
  // Wait for its first checkpoint and surface any earlier CLI errors.
  const check = () => {
    if (res.headersSent || !existsSync(statePath)) return;
    if (draft.previousLoopId) {
      // An old terminal checkpoint exists even if preparation fails.
      const runtime = readJsonFile(join(absDir, 'runtime.json'));
      const state = readJsonFile(statePath);
      if (!runtime?.loop_id || runtime.loop_id === draft.previousLoopId
          || !state?.mission_id || state.mission_id !== runtime.mission_id) return;
    }
    clearInterval(timer);
    preparing.delete(project);
    if (project === PROJECT_ROOT) syncDashboardBridge();
    res.json({ ok: true, status: 'launched' });
  };
  const timer = setInterval(check, 150);
  // A cancelled terminal briefing can leave a server without a bridge loop.
  const refresh = setInterval(() => {
    const updated = statSync(metricsPath, { throwIfNoEntry: false })?.mtimeMs || 0;
    if (project === PROJECT_ROOT && Date.now() - updated > 4000) syncDashboardBridge();
  }, 3000);
  child.once('error', err => { stderr = err.message; });
  child.once('close', code => {
    clearInterval(timer);
    clearInterval(refresh);
    starting.delete(project);
    preparing.delete(project);
    if (res.headersSent) {
      if (project === PROJECT_ROOT) syncDashboardBridge();
      return;
    }
    check();
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: stderr.trim() || `AbsoLoop exited before starting (exit ${code}).` });
    }
  });
}

app.post('/api/launch', (req, res) => {
  if (resetting.has(PROJECT_ROOT)) {
    return res.status(409).json({ ok: false, error: 'Restart already in progress.' });
  }
  const action = String(req.body?.action || '').toLowerCase();
  const current = readLaunchState();

  if (action === 'cancel') {
    if (current.status === 'pending') {
      writeStateFile('launch.json', {
        ...current,
        status: 'cancelled',
        ts: Date.now() / 1000,
      });
    }
    res.json({ ok: true, status: 'cancelled' });
    return;
  }

  if (action !== 'submit' && action !== 'start') {
    res.status(400).json({
      ok: false,
      error: `Unknown launch action '${action}'. Allowed: submit, cancel, start`,
    });
    return;
  }
  if (action === 'start' && ['pending', 'submitted'].includes(current.status)) {
    return res.status(409).json({ ok: false, error: 'A CLI launch is already in progress.' });
  }
  if (action === 'submit' && current.status !== 'pending') {
    res.status(409).json({
      ok: false,
      error: `No pending launch request (status: ${current.status})`,
    });
    return;
  }

  const body = req.body?.submission || {};
  if (body.useProject === true && !localDashboard(req)) {
    return res.status(403).json({ ok: false, error: 'Project access requires the local dashboard.' });
  }
  const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
  if (!objective) {
    res.status(400).json({ ok: false, error: 'Objective is required' });
    return;
  }
  const projectName = typeof body.projectName === 'string' && body.projectName.trim()
    ? body.projectName.trim()
    : '.';
  if (projectName !== '.' && !/^[A-Za-z0-9._-]+$/.test(projectName)) {
    res.status(400).json({
      ok: false,
      error: 'Project name must be letters/numbers/._- or "."',
    });
    return;
  }
  const submission = {
    objective,
    projectName,
    engine: typeof body.engine === 'string' ? body.engine.trim() : '',
    model: typeof body.model === 'string' ? body.model.trim() : '',
    delivery: typeof body.delivery === 'string' ? body.delivery.trim() : '',
    useProject: body.useProject === true,
  };
  if (action === 'start') return startMission(req, res, submission);
  writeStateFile('launch.json', {
    ...current,
    status: 'submitted',
    ts: Date.now() / 1000,
    submission,
  });
  res.json({ ok: true, status: 'submitted', submission });
});

// Mission quick actions delegate to the CLI, including factory reset.
app.post('/api/actions/:action', async (req, res) => {
  const action = String(req.params.action || '').toLowerCase();
  if (!ALLOWED_ACTIONS.has(action)) {
    res.status(400).json({
      ok: false,
      error: `Unknown action '${action}'. Allowed: ${[...ALLOWED_ACTIONS].join(', ')}`,
    });
    return;
  }

  const project = resolveProjectRoot();
  if (!existsSync(join(project, '.absoloop'))) {
    res.status(400).json({
      ok: false,
      error: `No .absoloop/ under ${project} — not an Absoloop project`,
    });
    return;
  }

  if (resetting.has(project)) {
    return res.status(409).json({ ok: false, error: 'Restart already in progress.' });
  }
  if (action === 'restart') {
    if (!localDashboard(req) || !req.is('application/json') || req.body?.confirmed !== true) {
      return res.status(403).json({ ok: false, error: 'Confirm Restart on the local dashboard.' });
    }
    const metrics = readStateFile('metrics.json');
    const resetId = readJsonFile(join(project, '.absoloop', 'restart.json'))?.id || '';
    if (!metrics || req.body.projectPath !== project || req.body.resetId !== resetId
        || req.body.loopId !== (metrics.loopId || '') || preparing.has(project)
        || readLaunchState().status === 'submitted') {
      return res.status(409).json({ ok: false, error: 'The project or loop changed. Refresh before restarting.' });
    }
    resetting.add(project);
    try {
      const result = await runAbsoloopAction('restart', [
        '--yes', `--expected-loop=${req.body.loopId}`, `--expected-reset=${resetId}`,
      ]);
      if (!result.ok) return res.status(409).json({ ok: false, error: result.message });
      return res.json({ ok: true, message: 'Ready for a new mission.' });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    } finally {
      resetting.delete(project);
    }
  }
  if (starting.has(project) && ['extend', 'resume'].includes(action)) {
    return res.status(409).json({ ok: false, error: 'A mission is starting.' });
  }
  const extraArgs = [];
  let extendNote = '';

  if (action === 'extend') {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (!note) {
      res.status(400).json({
        ok: false,
        error: 'Extend requires a continuation objective (body.note)',
      });
      return;
    }
    extendNote = note;
    extraArgs.push('-m', note);
  }
  if (action === 'abort') {
    extraArgs.push('--yes');
  }
  // Prefer gear-menu / runtime.json engine+model for the new/continued loop.
  if (action === 'extend' || action === 'resume') {
    extraArgs.push(...loopEngineArgs());
  }

  // Flip Kanban to STARTING before the CLI returns so polls never briefly
  // re-paint the old COMPLETED Run Results during extend/resume.
  if (action === 'extend' || action === 'resume') {
    markDashboardRestarting(action, extendNote);
  }

  try {
    const result = await runAbsoloopAction(action, extraArgs);
    // Approve/abort/report mutate mission files — refresh Kanban metrics so
    // the Approve button cannot stay green on a stale AWAITING_APPROVAL paint.
    if (action === 'approve' || action === 'abort' || action === 'report') {
      syncDashboardBridge();
    }
    res.status(result.ok || result.detached ? 200 : 500).json(result);
  } catch (err) {
    if (action === 'approve' || action === 'abort') {
      syncDashboardBridge();
    }
    res.status(500).json({
      ok: false,
      action,
      project,
      error: err?.message || String(err),
    });
  }
});

/**
 * Serve an archived loop report (HTML preferred, Markdown fallback) so the
 * Kanban card detail modal can deep-link into mission reports.
 */
app.get('/api/report/:loopId', (req, res) => {
  const loopId = String(req.params.loopId || '').trim();
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(loopId) || loopId.includes('..')) {
    res.status(400).json({ ok: false, error: 'invalid loop id' });
    return;
  }
  const absDir = join(resolveProjectRoot(), '.absoloop');
  const candidates = [
    join(absDir, 'reports', loopId, 'report.html'),
    join(absDir, 'runs', loopId, 'report.html'),
    join(absDir, 'reports', loopId, 'report.md'),
    join(absDir, 'runs', loopId, 'report.md'),
  ];

  // Archive dirs whose meta.json loopId differs from the directory name.
  const reportsRoot = join(absDir, 'reports');
  if (existsSync(reportsRoot)) {
    try {
      for (const name of readdirSync(reportsRoot)) {
        const metaPath = join(reportsRoot, name, 'meta.json');
        if (!existsSync(metaPath)) continue;
        try {
          const meta = JSON.parse(readFileSync(metaPath, 'utf-8'));
          if (String(meta?.loopId || '').trim() === loopId) {
            candidates.push(
              join(reportsRoot, name, 'report.html'),
              join(reportsRoot, name, 'report.md'),
            );
          }
        } catch { /* skip unreadable meta */ }
      }
    } catch { /* ignore scan errors */ }
  }

  // Live (unarchived) loop — its report sits at the .absoloop root.
  try {
    const runtimePath = join(absDir, 'runtime.json');
    if (existsSync(runtimePath)) {
      const runtime = JSON.parse(readFileSync(runtimePath, 'utf-8'));
      if (String(runtime?.loop_id || '').trim() === loopId) {
        candidates.push(join(absDir, 'report.html'), join(absDir, 'report.md'));
      }
    }
  } catch { /* ignore */ }

  const hit = candidates.find((p) => existsSync(p));
  if (!hit) {
    res.status(404).json({ ok: false, error: `no report found for ${loopId}` });
    return;
  }
  if (hit.endsWith('.md')) {
    res.type('text/plain; charset=utf-8');
  }
  // dotfiles must be allowed — reports live under the .absoloop directory.
  res.sendFile(hit, { dotfiles: 'allow' });
});

// SPA fallback
app.get('/{*splat}', (_req, res) => {
  res.sendFile(join(__dirname, 'dist', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`\n  ⚡ Absoloop ZComb dashboard at http://localhost:${PORT}`);
  console.log(`     state → ${STATE_DIR}`);
  console.log(`     project → ${resolveProjectRoot()}\n`);
});
