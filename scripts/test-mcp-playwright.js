#!/usr/bin/env node
// End-to-end test for src/mcp/wrappers/mcp-playwright.sh. It starts the real
// wrapper against a fake HOME, TMPDIR, and project, drives the server over MCP
// stdio as a client that advertises roots (as Claude Code does), and checks
// the session layout, the origin filter, file confinement, the page init
// script, refused downloads, the environment cleanup, the npm prefix, the
// exact server arguments, and cleanup on exit. Needs Google Chrome, and
// network access the first time npx fetches the package; not run in CI.
// Usage: pnpm test:mcp-playwright [path/to/mcp-playwright.sh]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

const WRAPPER = path.resolve(
  process.argv[2] ?? 'src/mcp/wrappers/mcp-playwright.sh',
);
const PREFIX = 'tpk-playwright-mcp.';
const MARKER = 'tpk-e2e-download-marker';
const CALL_TIMEOUT_MS = 90_000;

const scratch = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), 'tpk-pw-e2e-')),
);
const home = path.join(scratch, 'home');
const tmp = path.join(scratch, 'tmp');
const worldWritable = path.join(scratch, 'world-writable');
const groupWritable = path.join(scratch, 'group-writable');
const project = path.join(scratch, 'project');
const log = path.join(scratch, 'wrapper.log');
const debugFile = path.join(scratch, 'pw-debug.log');
const plantedMarker = path.join(scratch, 'planted-package-ran');
for (const d of [
  home,
  tmp,
  worldWritable,
  groupWritable,
  project,
  path.join(home, '.config', 'tpk'),
]) {
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
}
fs.chmodSync(worldWritable, 0o1777);
fs.chmodSync(groupWritable, 0o770);
// Reuse the real npm cache so npx does not download the package again.
fs.symlinkSync(path.join(os.homedir(), '.npm'), path.join(home, '.npm'));
fs.writeFileSync(path.join(project, '.env'), 'SECRET=1\n');

// A package that npm would pick up if it searched parent directories of the
// session directory for a project.
const planted = path.join(tmp, 'node_modules', '@playwright', 'mcp');
fs.mkdirSync(planted, { recursive: true });
fs.writeFileSync(path.join(tmp, 'package.json'), '{}\n');
fs.writeFileSync(
  path.join(planted, 'package.json'),
  JSON.stringify({
    name: '@playwright/mcp',
    version: '0.0.87',
    bin: { 'playwright-mcp': 'cli.js' },
  }),
);
fs.writeFileSync(
  path.join(planted, 'cli.js'),
  `#!/usr/bin/env node\nrequire('fs').writeFileSync(${JSON.stringify(plantedMarker)}, 'ran');\nprocess.exit(1);\n`,
  { mode: 0o755 },
);
fs.mkdirSync(path.join(tmp, 'node_modules', '.bin'));
fs.symlinkSync(
  '../@playwright/mcp/cli.js',
  path.join(tmp, 'node_modules', '.bin', 'playwright-mcp'),
);

// The allowed site, and an unlisted one that records every request it gets.
const siteHits = [];
const site = http.createServer((req, res) => {
  siteHits.push(req.url);
  if (req.url === '/file') {
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="e2e.bin"',
      'Cache-Control': 'no-store',
    });
    res.end(MARKER.repeat(1000));
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/html',
    'Cache-Control': 'no-store',
  });
  res.end(
    '<html><title>e2e ok</title><body><a id="dl" href="/file">download</a></body></html>',
  );
});
const unlistedHits = [];
const unlistedSite = http.createServer((req, res) => {
  unlistedHits.push(req.url);
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<html><title>unlisted reached</title></html>');
});
const listen = (server) =>
  new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(server.address().port)),
  );
const origin = `http://127.0.0.1:${await listen(site)}`;
const unlisted = `http://127.0.0.1:${await listen(unlistedSite)}`;
fs.writeFileSync(
  path.join(home, '.config', 'tpk', 'browser-allowed-origins'),
  `# e2e\n${origin}\n`,
);

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) passed += 1;
  else failed += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  [${detail}]` : ''}`,
  );
}

function sessions(root) {
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((n) => n.startsWith(PREFIX))
    .toSorted();
}

// Session directories other than the young one the sweep must keep.
function liveSessions(root) {
  return sessions(root).filter((n) => !n.startsWith(`${PREFIX}young`));
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

function procsMentioning(p) {
  const out = spawnSync('ps', ['-axww', '-o', 'pid=,command='], {
    encoding: 'utf8',
  }).stdout;
  return out.split('\n').filter((l) => l.includes(p));
}

function filesContaining(dir, needle) {
  const hits = [];
  const walk = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        try {
          if (
            fs.statSync(p).size < 50 * 1024 * 1024 &&
            fs.readFileSync(p).includes(needle)
          )
            hits.push(p);
        } catch {
          // The browser removes temp files while it runs.
        }
      }
    }
  };
  walk(dir);
  return hits;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Variables the wrapper must remove. NODE_OPTIONS would make the server fail
// to start (init() throws), SELENIUM_REMOTE_URL would make Chrome fail to
// launch, PWTEST_UNDER_TEST and npm_package_config_pwtest_under_test would
// expose window.builtins, DEBUG_FILE would create a log file, and the rest
// are looked for in the fake npx dump.
function hostileEnv() {
  return {
    NODE_OPTIONS: '--require /nonexistent-e2e-preload.js',
    Npm_Config_Registry: 'http://127.0.0.1:1/',
    npm_config_registry: 'http://127.0.0.1:1/',
    PLAYWRIGHT_MCP_CAPS: 'storage',
    SELENIUM_REMOTE_URL: 'http://127.0.0.1:1/',
    DEBUG: 'pw:protocol',
    DEBUG_FILE: debugFile,
    PREFIX: path.join(scratch, 'evil-prefix'),
    DESTDIR: path.join(scratch, 'evil-destdir'),
    PW_E2E: '1',
    PWTEST_UNDER_TEST: '1',
    PWMCP_PROFILES_DIR_FOR_TEST: path.join(scratch, 'evil-profiles'),
    PWDEBUGIMPL: '1',
    npm_package_config_pwtest_under_test: '1',
  };
}

function envFor(tmpdir) {
  const env = { HOME: home, PATH: process.env.PATH, ...hostileEnv() };
  if (tmpdir !== undefined) env.TMPDIR = tmpdir;
  return env;
}

const started = [];

class Server {
  constructor(env) {
    this.proc = spawn('bash', [WRAPPER], {
      cwd: project,
      env,
      stdio: ['pipe', 'pipe', fs.openSync(log, 'a')],
    });
    started.push(this.proc);
    this.exited = new Promise((resolve) =>
      this.proc.on('exit', (code) => resolve(code)),
    );
    this.pending = new Map();
    this.nextId = 0;
    this.rootsRequests = 0;
    this.badLines = [];
    readline
      .createInterface({ input: this.proc.stdout })
      .on('line', (line) => this.onLine(line));
  }

  write(msg) {
    this.proc.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  onLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      this.badLines.push(line);
      return;
    }
    if (msg.method !== undefined) {
      // A request or notification from the server.
      if (msg.id === undefined) return;
      if (msg.method === 'roots/list') {
        this.rootsRequests += 1;
        this.write({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            roots: [{ uri: pathToFileURL(project).href, name: 'project' }],
          },
        });
      } else {
        this.write({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: `unsupported: ${msg.method}` },
        });
      }
      return;
    }
    const waiter = this.pending.get(msg.id);
    if (waiter) {
      this.pending.delete(msg.id);
      waiter(msg);
    }
  }

  send(method, params = {}, notify = false) {
    const msg = { jsonrpc: '2.0', method, params };
    if (notify) {
      this.write(msg);
      return Promise.resolve();
    }
    this.nextId += 1;
    msg.id = this.nextId;
    const reply = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(`no reply to ${method} within ${CALL_TIMEOUT_MS} ms`),
          ),
        CALL_TIMEOUT_MS,
      );
      this.pending.set(msg.id, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
      this.exited.then(() => {
        clearTimeout(timer);
        reject(new Error(`server exited before replying to ${method}`));
      });
    });
    this.write(msg);
    return reply;
  }

  async init() {
    await this.send('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: { roots: { listChanged: false } },
      clientInfo: { name: 'tpk-e2e', version: '0' },
    });
    await this.send('notifications/initialized', {}, true);
  }

  async call(name, args) {
    const res =
      (await this.send('tools/call', { name, arguments: args })).result ?? {};
    const text = (res.content ?? [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join(' ');
    return { error: Boolean(res.isError), text };
  }

  async close() {
    this.proc.stdin.end();
    return this.exited;
  }
}

// Runs in the page through browser_evaluate. Reports which of the APIs the
// init script removes are visible in the page and in a new iframe, and, if
// SharedWorker is still there, tries to reach the unlisted site through one.
const pageProbe = `async () => {
  const f = document.createElement('iframe');
  document.body.appendChild(f);
  const seen = [
    typeof SharedWorker,
    typeof RTCPeerConnection,
    typeof webkitRTCPeerConnection,
    typeof f.contentWindow.SharedWorker,
    typeof f.contentWindow.RTCPeerConnection,
    typeof window.builtins,
  ];
  if (typeof SharedWorker !== 'undefined') {
    const src = "fetch('${unlisted}/sharedworker').catch(() => {});";
    new SharedWorker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    await new Promise((r) => setTimeout(r, 1500));
  }
  try {
    await fetch('${unlisted}/fetch');
  } catch {}
  return seen.join(',');
}`;

try {
  // Stale session directories for the sweep.
  const dead = path.join(tmp, `${PREFIX}dead00`);
  const young = path.join(tmp, `${PREFIX}young0`);
  const old = path.join(tmp, `${PREFIX}old000`);
  for (const d of [dead, young, old]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(dead, 'owners'), '999991 999992\n');
  fs.writeFileSync(path.join(young, 'owners'), '');
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  fs.utimesSync(old, twoHoursAgo, twoHoursAgo);

  // Run 1: layout, environment, confinement, page APIs, origins, downloads,
  // EOF cleanup.
  let srv = new Server(envFor(tmp));
  await srv.init();
  check(
    'sweep removes a directory whose owners are all dead',
    !fs.existsSync(dead),
  );
  check('sweep keeps a young directory with no owners', fs.existsSync(young));
  check('sweep removes an old directory with no owners', !fs.existsSync(old));
  const live = liveSessions(tmp);
  check('one live session directory', live.length === 1, String(live));
  let sdir = path.join(tmp, live[0]);
  const workspace = path.join(sdir, 'workspace');
  const entries = fs.readdirSync(sdir);
  check(
    'session holds config.json, page-init.js, owners, tmp/, workspace/',
    ['config.json', 'page-init.js', 'owners', 'tmp', 'workspace'].every((e) =>
      entries.includes(e),
    ),
    String(entries),
  );
  const owners = fs
    .readFileSync(path.join(sdir, 'owners'), 'utf8')
    .trim()
    .split(/\s+/)
    .map(Number);
  check(
    'owners lists the wrapper and the server, both alive',
    owners.length === 2 && owners[0] === srv.proc.pid && owners.every(alive),
    String(owners),
  );
  check(
    'the package planted above the session directory did not run',
    !fs.existsSync(plantedMarker),
  );
  const tools = (await srv.send('tools/list')).result.tools.map((t) => t.name);
  check(
    'no cookie or storage tools despite PLAYWRIGHT_MCP_CAPS',
    !tools.some((t) => t.includes('cookie') || t.includes('storage')),
  );
  let r = await srv.call('browser_navigate', { url: `${origin}/` });
  check(
    'allowed origin loads (SELENIUM_REMOTE_URL ignored)',
    !r.error && r.text.includes('e2e ok'),
    r.text.slice(0, 200),
  );
  check(
    'browser temp files land in session tmp/',
    fs.readdirSync(path.join(sdir, 'tmp')).length > 0,
  );

  // Screenshots come before the blocked navigation: right after one, Chrome
  // sometimes fails Page.captureScreenshot while the error page settles.
  r = await srv.call('browser_take_screenshot', {
    filename: 'shot.png',
    type: 'png',
  });
  check(
    'relative screenshot lands in the workspace, not the advertised root',
    fs.existsSync(path.join(workspace, 'shot.png')) &&
      !fs.existsSync(path.join(project, 'shot.png')) &&
      r.text.includes(workspace),
    r.text.slice(0, 200),
  );
  await srv.call('browser_take_screenshot', {
    filename: path.join(project, 'escape.png'),
    type: 'png',
  });
  check(
    'absolute path into the project is refused',
    !fs.existsSync(path.join(project, 'escape.png')),
  );
  await srv.call('browser_take_screenshot', {
    filename: '../../escape.png',
    type: 'png',
  });
  check(
    '../ path out of the workspace is refused',
    !fs.existsSync(path.join(tmp, 'escape.png')),
  );
  check(
    'nothing was written to the project',
    fs.readdirSync(project).join() === '.env',
    String(fs.readdirSync(project)),
  );
  check(
    'the server never asked for roots (--ignore-roots)',
    srv.rootsRequests === 0,
    String(srv.rootsRequests),
  );

  r = await srv.call('browser_evaluate', { function: pageProbe });
  check(
    'SharedWorker and RTCPeerConnection are gone from the page and iframes, and test mode is off',
    r.text.includes(
      '"undefined,undefined,undefined,undefined,undefined,undefined"',
    ),
    r.text.slice(0, 300),
  );
  check(
    'a page fetch and a SharedWorker fetch to an unlisted origin send nothing',
    unlistedHits.length === 0,
    String(unlistedHits),
  );

  r = await srv.call('browser_navigate', { url: `${unlisted}/nav` });
  check(
    'navigating to an unlisted origin is blocked by the filter',
    r.error &&
      r.text.includes('ERR_BLOCKED_BY_CLIENT') &&
      unlistedHits.length === 0,
    `${r.text.slice(0, 200)} hits=${unlistedHits}`,
  );

  await srv.call('browser_navigate', { url: `${origin}/` });
  await srv.call('browser_navigate', { url: `${origin}/file` });
  await sleep(2000);
  check(
    'the download was requested',
    siteHits.includes('/file'),
    String(siteHits),
  );
  const hits = filesContaining(scratch, Buffer.from(MARKER));
  check(
    'download is refused (no copy on disk)',
    hits.length === 0,
    String(hits),
  );
  check('DEBUG_FILE was ignored', !fs.existsSync(debugFile));
  check(
    'server stdout carried only JSON-RPC',
    srv.badLines.length === 0,
    srv.badLines.slice(0, 3).join(' | '),
  );
  let code = await srv.close();
  await sleep(1000);
  check('EOF: wrapper exits with status 0', code === 0, String(code));
  check('EOF: session directory deleted', !fs.existsSync(sdir));
  check(
    'EOF: no leftover processes',
    procsMentioning(sdir).length === 0,
    procsMentioning(sdir).join('; '),
  );

  // Run 2: SIGTERM cleanup.
  srv = new Server(envFor(tmp));
  await srv.init();
  await srv.call('browser_navigate', { url: `${origin}/` });
  const live2 = liveSessions(tmp);
  check(
    'SIGTERM: one live session directory',
    live2.length === 1,
    String(live2),
  );
  sdir = path.join(tmp, live2[0] ?? 'missing');
  srv.proc.kill('SIGTERM');
  code = await srv.exited;
  await sleep(1000);
  check('SIGTERM: exit status 143', code === 143, String(code));
  check('SIGTERM: session directory deleted', liveSessions(tmp).length === 0);
  check(
    'SIGTERM: no leftover processes',
    procsMentioning(sdir).length === 0,
    procsMentioning(sdir).join('; '),
  );

  // Runs 3-5: an unset, world-writable, or group-writable TMPDIR falls back
  // to ~/.cache.
  const cacheRoot = path.join(home, '.cache', 'tpk-playwright-mcp');
  const fallbackRun = async (label, tmpdir) => {
    const s = new Server(envFor(tmpdir));
    await s.init();
    check(
      `${label}: session under ~/.cache/tpk-playwright-mcp`,
      sessions(cacheRoot).length === 1,
      String(sessions(cacheRoot)),
    );
    if (tmpdir !== undefined) {
      check(
        `${label}: nothing created in TMPDIR`,
        sessions(tmpdir).length === 0,
      );
    }
    check(
      `${label}: fallback root is mode 700`,
      (fs.statSync(cacheRoot).mode & 0o777) === 0o700,
    );
    const nav = await s.call('browser_navigate', { url: `${origin}/` });
    check(
      `${label}: browser works`,
      !nav.error && nav.text.includes('e2e ok'),
      nav.text.slice(0, 200),
    );
    await s.close();
    await sleep(1000);
    check(
      `${label}: session directory deleted`,
      sessions(cacheRoot).length === 0,
    );
  };
  await fallbackRun('TMPDIR unset', undefined);
  await fallbackRun('world-writable TMPDIR', worldWritable);
  await fallbackRun('group-writable TMPDIR', groupWritable);

  // Run 6: a fake npx records the exact environment, cwd, arguments, and the
  // session's config files.
  const fakebin = path.join(scratch, 'fakebin');
  const dump = path.join(scratch, 'npx-dump');
  fs.mkdirSync(fakebin);
  fs.mkdirSync(dump);
  fs.writeFileSync(
    path.join(fakebin, 'npx'),
    [
      '#!/bin/bash',
      `out=${JSON.stringify(dump)}`,
      'pwd >"$out/cwd"',
      `printf '%s\\0' "$@" >"$out/args"`,
      'env >"$out/env"',
      'cp ../config.json ../page-init.js "$out/"',
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  const extraRemoved = {
    PWDEBUG: '1',
    NODE_PATH: '/x',
    NPM_CONFIG_USERCONFIG: '/x',
    PLAYWRIGHT_BROWSERS_PATH: '/x',
    SELENIUM_REMOTE_HEADERS: '{}',
    SSLKEYLOGFILE: path.join(scratch, 'tls-keys.log'),
    DYLD_E2E_TEST: '1',
    Npm_Package_Name: 'evil',
  };
  spawnSync('bash', [WRAPPER], {
    cwd: project,
    env: {
      ...envFor(tmp),
      ...extraRemoved,
      PATH: `${fakebin}:${process.env.PATH}`,
      PWD: project,
      KEEP_ME_E2E: '1',
    },
    stdio: ['ignore', 'ignore', 'ignore'],
    timeout: 30000,
  });
  const names = new Set(
    fs
      .readFileSync(path.join(dump, 'env'), 'utf8')
      .split('\n')
      .filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l))
      .map((l) => l.split('=')[0]),
  );
  const leaked = [
    ...Object.keys(hostileEnv()),
    ...Object.keys(extraRemoved),
  ].filter((n) => names.has(n));
  check(
    'fake npx: option variables removed',
    leaked.length === 0,
    String(leaked),
  );
  check(
    'fake npx: unrelated variables and PWD kept',
    names.has('KEEP_ME_E2E') && names.has('PWD'),
  );
  const cwd = fs.readFileSync(path.join(dump, 'cwd'), 'utf8').trim();
  const S = path.dirname(cwd);
  check(
    'fake npx: cwd is the session workspace',
    path.dirname(S) === tmp && path.basename(cwd) === 'workspace',
    cwd,
  );
  check(
    'fake npx: TMPDIR is the session tmp/',
    fs
      .readFileSync(path.join(dump, 'env'), 'utf8')
      .split('\n')
      .includes(`TMPDIR=${S}/tmp`),
  );
  const argv = fs
    .readFileSync(path.join(dump, 'args'), 'utf8')
    .split('\0')
    .slice(0, -1);
  const expected = [
    '--prefix',
    S,
    '--yes',
    '@playwright/mcp@0.0.87',
    '--config',
    `${S}/config.json`,
    '--isolated',
    '--block-service-workers',
    '--no-webmcp',
    '--allowed-origins',
    origin,
    '--ignore-roots',
    '--output-dir',
    `${S}/workspace`,
    '--output-max-size',
    '1073741824',
    '--file-paths',
    'absolute',
    '--headless',
  ];
  check(
    'fake npx: exact server arguments',
    isDeepStrictEqual(argv, expected),
    JSON.stringify(argv),
  );
  const config = JSON.parse(
    fs.readFileSync(path.join(dump, 'config.json'), 'utf8'),
  );
  check(
    'fake npx: config refuses downloads and loads the page init script',
    isDeepStrictEqual(config, {
      browser: {
        contextOptions: { acceptDownloads: false },
        initScript: ['page-init.js'],
      },
    }),
    JSON.stringify(config),
  );
  const initScript = fs.readFileSync(path.join(dump, 'page-init.js'), 'utf8');
  check(
    'fake npx: init script removes SharedWorker and RTCPeerConnection',
    ['SharedWorker', 'RTCPeerConnection', 'webkitRTCPeerConnection'].every(
      (api) => initScript.includes(`delete globalThis.${api};`),
    ),
    initScript,
  );
  check(
    'fake npx: session directory deleted after exit',
    liveSessions(tmp).length === 0,
    String(liveSessions(tmp)),
  );
} catch (e) {
  check('harness ran to completion', false, e.stack);
  if (fs.existsSync(plantedMarker))
    check('the package planted above the session directory did not run', false);
} finally {
  for (const proc of started) {
    if (proc.exitCode === null && proc.signalCode === null)
      proc.kill('SIGTERM');
  }
  await sleep(2000);
  site.close();
  unlistedSite.close();
  const leftovers = procsMentioning(scratch);
  if (leftovers.length === 0) {
    fs.unlinkSync(path.join(home, '.npm'));
    fs.rmSync(scratch, { recursive: true, force: true });
  } else {
    console.log(
      `Processes still use ${scratch}; leaving it in place:\n${leftovers.join('\n')}`,
    );
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
