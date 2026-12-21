#!/usr/bin/env node
/**
 * MiniGIS + teaching site one-command local launcher.
 *
 * Windows: double-click start-all.cmd
 * Any platform: node start-all.cjs
 *
 * This file does not read or print API keys, modify package.json, or kill
 * processes that occupy the required ports.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');
const readline = require('node:readline');

const ROOT = __dirname;
const PARENT = path.dirname(ROOT);
const MINIGIS_PORT = 5000;
const LEARN_PORT = 5174;

const args = process.argv.slice(2);
const options = {
  noBrowser: false,
  miniOnly: false,
  learnDir: process.env.MINIGIS_LEARN_DIR || '',
  timeoutMs: 120_000,
};

function printHelp() {
  console.log(`
MiniGIS local launcher

Usage:
  node start-all.cjs [options]

Options:
  --learn-dir <path>   Teaching-site project directory.
  --mini-only          Start only MiniGIS when the teaching site is absent.
  --no-browser         Do not open a browser after services are ready.
  --timeout-sec <n>    Startup timeout in seconds (default: 120).
  --help               Show this help.

Environment:
  MINIGIS_LEARN_DIR can also point to the teaching-site directory.
`);
}

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--no-browser') options.noBrowser = true;
  else if (arg === '--mini-only') options.miniOnly = true;
  else if (arg === '--help' || arg === '-h') {
    printHelp();
    process.exit(0);
  } else if (arg === '--learn-dir') {
    options.learnDir = args[i + 1] || '';
    i += 1;
  } else if (arg.startsWith('--learn-dir=')) {
    options.learnDir = arg.slice('--learn-dir='.length);
  } else if (arg === '--timeout-sec') {
    const value = Number(args[i + 1]);
    if (!Number.isFinite(value) || value <= 0) fail('--timeout-sec must be a positive number.');
    options.timeoutMs = Math.round(value * 1000);
    i += 1;
  } else {
    fail(`Unknown option: ${arg}\nRun "node start-all.cjs --help" for usage.`);
  }
}

function info(message) {
  console.log(`[MiniGIS] ${message}`);
}

function fail(message) {
  console.error(`[MiniGIS] ERROR: ${message}`);
  process.exit(1);
}

function pathExists(filePath) {
  try {
    return fs.existsSync(filePath);
  } catch {
    return false;
  }
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function isMiniGisDir(dir) {
  return Boolean(
    dir &&
      pathExists(path.join(dir, 'package.json')) &&
      pathExists(path.join(dir, 'server', 'server.ts')) &&
      pathExists(path.join(dir, 'src')),
  );
}

function isLearnDir(dir, explicit = false) {
  if (
    !dir ||
    !pathExists(path.join(dir, 'package.json')) ||
    !pathExists(path.join(dir, 'server', 'server.ts')) ||
    !pathExists(path.join(dir, 'index.html'))
  ) {
    return false;
  }
  // A path explicitly supplied by the user only needs the expected structure.
  if (explicit) return true;

  const pkg = readJson(path.join(dir, 'package.json'));
  const name = pkg ? String(pkg.name || '') : '';
  const description = pkg ? String(pkg.description || '') : '';
  const baseName = path.basename(dir);
  return /learn|teaching|web-learn|教学/i.test(`${name} ${description} ${baseName}`);
}

function resolveUserDir(value) {
  if (!value) return '';
  return path.resolve(process.cwd(), value);
}

function locateLearnDir() {
  const explicit = resolveUserDir(options.learnDir);
  if (explicit) {
    if (!isLearnDir(explicit, true)) {
      fail(
        `The teaching-site directory is invalid: ${explicit}\n` +
          'It must contain package.json, index.html and server/server.ts.',
      );
    }
    return explicit;
  }

  const candidateNames = [
    'web_learn',
    '开源MINIGIS教学站',
    'MINIGIS教学站',
    '教学站',
    'web-learn',
    'teaching-site',
  ];
  const candidates = [];
  for (const name of candidateNames) {
    candidates.push(path.join(PARENT, name));
    candidates.push(path.join(ROOT, name));
  }

  for (const candidate of candidates) {
    if (isLearnDir(candidate)) return candidate;
  }

  // Support a renamed sibling folder without scanning outside the package root.
  try {
    for (const entry of fs.readdirSync(PARENT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(PARENT, entry.name);
      if (candidate !== ROOT && isLearnDir(candidate)) return candidate;
    }
  } catch {
    // Known candidate checks above are sufficient if the parent cannot be listed.
  }

  return '';
}

function checkNodeVersion() {
  const match = process.versions.node.match(/^(\d+)\.(\d+)\./);
  if (!match) fail(`Cannot parse Node.js version: ${process.versions.node}`);
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major < 20 || (major === 20 && minor < 19)) {
    fail(`Node.js 20.19+ is required. Current version: ${process.versions.node}`);
  }
  info(`Node.js ${process.versions.node}`);
}

function hasDependencies(dir) {
  return [
    path.join(dir, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    path.join(dir, 'node_modules', 'vite', 'package.json'),
    path.join(dir, 'node_modules', 'express', 'package.json'),
  ].every(pathExists);
}

function commandWorks(command, prefixArgs, cwd) {
  const result = spawnSync(command, [...prefixArgs, '--version'], {
    cwd,
    shell: process.platform === 'win32',
    stdio: 'ignore',
    env: childEnv,
  });
  return result.status === 0;
}

function selectPnpm(cwd) {
  if (commandWorks('pnpm', [], cwd)) return { command: 'pnpm', prefix: [] };
  if (commandWorks('corepack', ['pnpm'], cwd)) {
    return { command: 'corepack', prefix: ['pnpm'] };
  }
  if (commandWorks('npx', ['--yes', 'pnpm@9.0.0'], cwd)) {
    return { command: 'npx', prefix: ['--yes', 'pnpm@9.0.0'] };
  }
  return null;
}

function ensureDependencies(dir, label) {
  if (hasDependencies(dir)) return;

  info(`${label}: dependencies are incomplete. Installing with pnpm (lockfile frozen)...`);
  const pnpm = selectPnpm(dir);
  if (!pnpm) {
    fail(
      `${label}: pnpm 9+ is unavailable and Corepack/npx could not provide it.\n` +
        'Install Node.js 20.19+ with npm, then run "corepack enable" or "npm install -g pnpm@9" and retry.',
    );
  }

  const result = spawnSync(
    pnpm.command,
    [...pnpm.prefix, 'install', '--prod=false', '--frozen-lockfile'],
    {
      cwd: dir,
      shell: process.platform === 'win32',
      stdio: 'inherit',
      env: childEnv,
    },
  );

  if (result.error || result.status !== 0) {
    fail(
      `${label}: dependency installation failed${result.error ? `: ${result.error.message}` : ''}.\n` +
        'Check the network and pnpm messages above. No service was started for this project.',
    );
  }
  if (!hasDependencies(dir)) {
    fail(`${label}: installation finished but tsx/Vite/Express are still missing.`);
  }
}

function httpRequest(port, requestPath, validateBody) {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: '127.0.0.1',
        port,
        path: requestPath,
        agent: false,
        timeout: 2500,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          if (body.length < 65_536) body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            resolve(null);
            return;
          }
          try {
            resolve(validateBody(body) ? body : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

function httpJson(port, requestPath, validateJson) {
  return httpRequest(port, requestPath, (body) => {
    try {
      return validateJson(JSON.parse(body));
    } catch {
      return false;
    }
  });
}

function checkMiniGis(port) {
  return httpJson(port, '/api/health', (body) => body && body.status === 'ok');
}

async function checkLearn(port) {
  const status = await httpJson(port, '/api/ai-status', (body) => body && body.ok === true);
  if (status) return status;
  // The open-source teaching site may not include the optional AI endpoint.
  return httpRequest(port, '/', (body) => /<html[\s>]/i.test(body));
}

function listeningPids(port) {
  if (process.platform === 'win32') {
    const result = spawnSync('netstat.exe', ['-ano'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (result.status !== 0 || !result.stdout) return [];
    const pids = new Set();
    for (const line of result.stdout.split(/\r?\n/)) {
      if (!/\bLISTENING\b/i.test(line)) continue;
      const match = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i);
      if (match && Number(match[1]) === port) pids.add(Number(match[2]));
    }
    return [...pids];
  }

  const commands = [
    ['lsof', [`-iTCP:${port}`, '-sTCP:LISTEN', '-t']],
    ['ss', ['-H', '-lntp', `sport = :${port}`]],
  ];
  for (const [command, commandArgs] of commands) {
    const result = spawnSync(command, commandArgs, { encoding: 'utf8' });
    if (result.status !== 0 || !result.stdout) continue;
    const pids = new Set();
    for (const match of result.stdout.matchAll(/pid=(\d+)/g)) pids.add(Number(match[1]));
    for (const line of result.stdout.split(/\r?\n/)) {
      if (/^\d+$/.test(line.trim())) pids.add(Number(line.trim()));
    }
    if (pids.size > 0) return [...pids];
  }
  return [];
}

function describePids(pids) {
  return pids.length > 0 ? pids.join(', ') : 'unknown PID';
}

function ensurePortAvailable(port, label, healthy) {
  if (healthy) {
    info(`${label}: already running on port ${port}; the launcher will reuse it.`);
    return true;
  }
  const pids = listeningPids(port);
  if (pids.length > 0) {
    fail(
      `${label}: port ${port} is occupied by PID ${describePids(pids)}, but it did not pass this app's health check.\n` +
        'Close that process or change its port, then run this launcher again. It was not killed automatically.',
    );
  }
  return false;
}

const childEnv = { ...process.env };
childEnv.NODE_ENV = 'development';
childEnv.HOSTNAME = 'localhost';
childEnv.PORT = String(MINIGIS_PORT);
childEnv.LEARN_PORT = String(LEARN_PORT);
childEnv.COREPACK_ENABLE_DOWNLOAD_PROMPT = '0';
// An existing empty value also prevents dotenv from loading COZE_PROJECT_ENV=PROD
// from a local .env and switching this launcher into production mode.
childEnv.COZE_PROJECT_ENV = '';

const children = new Map();
let shuttingDown = false;
let unexpectedExit = false;

function prefixStream(stream, label) {
  const rl = readline.createInterface({ input: stream });
  rl.on('line', (line) => {
    if (line.trim()) console.log(`[${label}] ${line}`);
  });
}

function startService(service) {
  const tsxCli = path.join(service.dir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  info(`${service.label}: starting on http://localhost:${service.port}`);

  const child = spawn(process.execPath, [tsxCli, 'server/server.ts'], {
    cwd: service.dir,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
  });

  service.child = child;
  children.set(child.pid, { child, service });
  prefixStream(child.stdout, service.short);
  prefixStream(child.stderr, service.short);

  child.on('error', (error) => {
    console.error(`[${service.short}] failed to start: ${error.message}`);
    unexpectedExit = true;
  });

  child.on('exit', (code, signal) => {
    children.delete(child.pid);
    if (shuttingDown) return;
    unexpectedExit = true;
    console.error(
      `[${service.short}] stopped unexpectedly (${signal || `exit code ${code}`}). ` +
        'Review the service output above.',
    );
    void shutdown(1);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForReady(service) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < options.timeoutMs) {
    if (unexpectedExit) throw new Error(`${service.label} exited before becoming ready.`);
    if (service.reused || (await service.check(service.port))) {
      info(`${service.label}: ready at ${service.url}`);
      return;
    }
    await sleep(1000);
  }
  throw new Error(
    `${service.label} did not become ready within ${Math.round(options.timeoutMs / 1000)} seconds.\n` +
      'Review the service output above and check whether another process is using its port.',
  );
}

function openBrowser(url) {
  if (options.noBrowser) return;
  try {
    if (process.platform === 'win32') {
      spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // The URLs are printed below; failure to open a browser is not a startup failure.
  }
}

let shutdownPromise = null;
async function shutdown(exitCode) {
  if (shutdownPromise) return shutdownPromise;
  shuttingDown = true;
  shutdownPromise = (async () => {
    for (const { child } of children.values()) {
      try {
        if (!child.killed) child.kill();
      } catch {
        // The process may already have exited.
      }
    }
    await sleep(300);
    for (const { child } of children.values()) {
      try {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      } catch {
        // Best-effort cleanup only.
      }
    }
    process.exitCode = exitCode;
    if (exitCode !== 0) process.exit(exitCode);
  })();
  return shutdownPromise;
}

process.on('SIGINT', () => {
  info('Stopping services started by this launcher...');
  void shutdown(0);
});
process.on('SIGTERM', () => void shutdown(0));
process.on('exit', () => {
  for (const { child } of children.values()) {
    try {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    } catch {
      // Best-effort cleanup only.
    }
  }
});

async function main() {
  checkNodeVersion();
  if (!isMiniGisDir(ROOT)) {
    fail(`start-all.cjs must be placed in the MiniGIS project root. Current directory: ${ROOT}`);
  }

  const learnDir = locateLearnDir();
  if (!learnDir) {
    if (options.miniOnly) {
      info('Teaching site not found; --mini-only is set, so only MiniGIS will start.');
    } else {
      console.log('\n[MiniGIS] WARNING: Teaching-site project was not found.');
      console.log(`[MiniGIS] Expected a sibling "web_learn" or "开源MINIGIS教学站" directory of: ${ROOT}`);
      console.log('[MiniGIS] MiniGIS will still start. When the teaching site is available,');
      console.log('[MiniGIS] place it there or run: node start-all.cjs --learn-dir "D:\\path\\to\\teaching-site"\n');
    }
  } else {
    info(`Teaching site: ${learnDir}`);
  }

  const miniHealthy = await checkMiniGis(MINIGIS_PORT);
  const miniReused = ensurePortAvailable(MINIGIS_PORT, 'MiniGIS', miniHealthy);

  let learnHealthy = false;
  let learnReused = true;
  if (learnDir) {
    learnHealthy = await checkLearn(LEARN_PORT);
    learnReused = ensurePortAvailable(LEARN_PORT, 'Teaching site', learnHealthy);
  }

  // Install only for services that this launcher actually starts. Reusing a
  // healthy instance must not mutate its directory or require pnpm.
  if (!miniReused) ensureDependencies(ROOT, 'MiniGIS');
  if (learnDir && !learnReused) ensureDependencies(learnDir, 'Teaching site');

  const services = [
    {
      key: 'mini',
      label: 'MiniGIS',
      short: 'gis',
      dir: ROOT,
      port: MINIGIS_PORT,
      url: `http://localhost:${MINIGIS_PORT}/`,
      check: checkMiniGis,
      reused: miniReused,
      child: null,
    },
  ];
  if (learnDir) {
    services.push({
      key: 'learn',
      label: 'Teaching site',
      short: 'learn',
      dir: learnDir,
      port: LEARN_PORT,
      url: `http://localhost:${LEARN_PORT}/`,
      check: checkLearn,
      reused: learnReused,
      child: null,
    });
  }

  if (!miniReused) startService(services[0]);
  if (learnDir && !learnReused) startService(services[1]);

  try {
    await Promise.all(services.filter((service) => !service.reused).map(waitForReady));
  } catch (error) {
    console.error(`[MiniGIS] ERROR: ${error.message}`);
    await shutdown(1);
    return;
  }

  const activeLearn = services.find((service) => service.key === 'learn');
  console.log('\n------------------------------------------------------------');
  console.log(`MiniGIS:       http://localhost:${MINIGIS_PORT}/`);
  if (activeLearn) {
    console.log(`Teaching site: http://localhost:${LEARN_PORT}/`);
  }
  console.log('------------------------------------------------------------\n');

  const startedChildren = services.some((service) => service.child);
  if (startedChildren) {
    info('Services are running in this window. Press Ctrl+C to stop the processes started here.');
  } else {
    info('All detected services were already running. This launcher will exit without stopping them.');
  }

  openBrowser(activeLearn ? activeLearn.url : services[0].url);

  if (!startedChildren) return;

  // Keep the launcher alive while child processes own the event loop. If all
  // children exit, the exit handlers perform the same cleanup and set the code.
  await new Promise(() => {});
}

main().catch((error) => {
  console.error(`[MiniGIS] ERROR: ${error && error.stack ? error.stack : error}`);
  void shutdown(1).then(() => process.exit(1));
});
