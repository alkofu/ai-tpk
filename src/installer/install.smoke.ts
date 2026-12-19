// Install smoke test: runs the real ./install.sh against a throwaway HOME and
// checks that everything it installs is self-contained, i.e. nothing under the
// destination points back into the repository checkout.
//
// Not named *.test.ts on purpose: it needs the built bundles in dist/, so it is
// run by `pnpm run test:install` (which builds first) rather than `pnpm test`.

import { spawn, spawnSync } from 'node:child_process';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LITE_EXCLUDED_PATHS } from './constants.js';

const repoRoot = fs.realpathSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
);

// Directories the installer writes into under HOME.
const INSTALLED_ROOTS = ['.claude', '.ai-tpk', 'bin', '.cursor'];

function listEntries(dir: string): string[] {
  const entries: string[] = [];
  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, dirent.name);
    entries.push(full);
    if (dirent.isDirectory()) {
      entries.push(...listEntries(full));
    }
  }
  return entries;
}

/** Returns a description of every way `entry` refers back to the repository. */
function repoReferences(entry: string): string[] {
  const found: string[] = [];
  const stat = fs.lstatSync(entry);

  if (stat.isSymbolicLink()) {
    const target = path.resolve(path.dirname(entry), fs.readlinkSync(entry));
    if (target === repoRoot || target.startsWith(repoRoot + path.sep)) {
      found.push(`${entry} is a symlink into the repo (${target})`);
    }
    return found;
  }

  if (stat.isFile() && fs.readFileSync(entry).includes(repoRoot)) {
    found.push(`${entry} contains the repo path ${repoRoot}`);
  }
  return found;
}

/** Runs the real install.sh in a throwaway HOME and returns the installed entries. */
function runInstall(
  args: string[],
  check: (home: string, installed: string[]) => void,
): void {
  for (const bundle of ['dist/installer.js', 'dist/launcher.cjs']) {
    assert.ok(
      fs.existsSync(path.join(repoRoot, bundle)),
      `${bundle} is missing; run 'pnpm run build' first`,
    );
  }

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'tpk-install-smoke-'));
  try {
    const home = path.join(scratch, 'home');
    const stubBin = path.join(scratch, 'bin');
    fs.mkdirSync(home);
    fs.mkdirSync(stubBin);

    // A `claude` that always fails makes the installer skip MCP registration,
    // so the test never touches a real Claude CLI or its configuration.
    const stub = path.join(stubBin, 'claude');
    fs.writeFileSync(stub, '#!/bin/sh\nexit 1\n');
    fs.chmodSync(stub, 0o755);

    const result = spawnSync(
      'bash',
      [path.join(repoRoot, 'install.sh'), ...args],
      {
        cwd: scratch,
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: home,
          PATH: `${stubBin}${path.delimiter}${process.env['PATH'] ?? ''}`,
        },
      },
    );
    assert.equal(
      result.status,
      0,
      `install.sh exited ${String(result.status)}\n${result.stdout}\n${result.stderr}`,
    );

    const installed = INSTALLED_ROOTS.flatMap((name) => {
      const dir = path.join(home, name);
      return fs.existsSync(dir) ? [dir].concat(listEntries(dir)) : [];
    });

    for (const expected of ['.claude', '.ai-tpk', 'bin']) {
      assert.ok(
        installed.includes(path.join(home, expected)),
        `expected ~/${expected} to be created by the install`,
      );
    }

    const references = installed.flatMap(repoReferences);
    assert.deepEqual(
      references,
      [],
      `installed artifacts refer back to the repository:\n${references.join('\n')}`,
    );

    check(home, installed);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

test('install.sh installs self-contained artifacts into an empty HOME', () => {
  runInstall([], (home) => {
    for (const rel of LITE_EXCLUDED_PATHS) {
      assert.ok(
        fs.existsSync(path.join(home, '.claude', rel)),
        `the full profile should install ${rel}`,
      );
    }
  });
});

test('install.sh --profile lite leaves out the DM pipeline and keeps the lite paths', () => {
  runInstall(['--profile', 'lite'], (home) => {
    const claude = path.join(home, '.claude');
    for (const rel of LITE_EXCLUDED_PATHS) {
      assert.ok(
        !fs.existsSync(path.join(claude, rel)),
        `the lite profile should not install ${rel}`,
      );
    }
    // What /wayblade, /implement-issue, /review-changes, and /draft-issue need.
    for (const rel of [
      'skills/wayblade/SKILL.md',
      'skills/issue-drafting/SKILL.md',
      'commands/draft-issue.md',
      'skills/planning/SKILL.md',
      'skills/implementation-discipline/SKILL.md',
      'skills/validate-issue/SKILL.md',
      'commands/implement-issue.md',
      'commands/review-changes.md',
      'commands/open-pr.md',
      'agents/ruinor.md',
      'agents/riskmancer.md',
      'agents/tracebloom.md',
      'references/review-gates.md',
      'references/verdict-taxonomy.md',
      'settings.json',
      'CLAUDE.md',
    ]) {
      assert.ok(
        fs.existsSync(path.join(claude, rel)),
        `the lite profile should install ${rel}`,
      );
    }
  });
});

test('install.sh --local-endpoint and --local-model write the endpoint settings', () => {
  runInstall(
    [
      '--profile',
      'lite',
      '--local-endpoint',
      'http://localhost:11434',
      '--local-model',
      'local-model:latest',
    ],
    (home) => {
      const settings = JSON.parse(
        fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'),
      ) as { env: Record<string, string>; hooks: unknown };
      assert.equal(
        settings.env['ANTHROPIC_BASE_URL'],
        'http://localhost:11434',
      );
      for (const alias of ['OPUS', 'SONNET', 'HAIKU']) {
        assert.equal(
          settings.env[`ANTHROPIC_DEFAULT_${alias}_MODEL`],
          'local-model:latest',
        );
      }
      assert.equal(settings.env['MODEL_FIT_ADVISOR_DISABLE'], '1');
      // The template's own settings are still there.
      assert.ok(settings.hooks);
    },
  );
});

/** Runs install.sh asynchronously so a server in this process can answer it. */
function runInstallAsync(
  home: string,
  args: string[],
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // Same stub as runInstall: a failing `claude` makes the installer skip MCP
    // registration, so the test never runs a real Claude CLI.
    const stubBin = path.join(path.dirname(home), 'bin');
    fs.mkdirSync(stubBin, { recursive: true });
    const stub = path.join(stubBin, 'claude');
    fs.writeFileSync(stub, '#!/bin/sh\nexit 1\n');
    fs.chmodSync(stub, 0o755);
    const child = spawn('bash', [path.join(repoRoot, 'install.sh'), ...args], {
      env: {
        ...process.env,
        HOME: home,
        PATH: `${stubBin}${path.delimiter}${process.env['PATH'] ?? ''}`,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('install.sh detects the model from the endpoint when --local-model is absent', async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'tpk-install-smoke-'));
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(
      req.url === '/api/tags'
        ? JSON.stringify({ models: [{ name: 'served-model' }] })
        : '{}',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const home = path.join(scratch, 'home');
    fs.mkdirSync(home);
    const { port } = server.address() as AddressInfo;
    const result = await runInstallAsync(home, [
      '--profile',
      'lite',
      '--local-endpoint',
      `http://127.0.0.1:${port}`,
    ]);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const settings = JSON.parse(
      fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'),
    ) as { env: Record<string, string> };
    assert.equal(settings.env['ANTHROPIC_DEFAULT_OPUS_MODEL'], 'served-model');
    assert.equal(
      settings.env['ANTHROPIC_BASE_URL'],
      `http://127.0.0.1:${port}`,
    );
  } finally {
    server.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test('install.sh installs nothing when the endpoint cannot be asked for its model', async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'tpk-install-smoke-'));
  try {
    const home = path.join(scratch, 'home');
    fs.mkdirSync(home);
    // Port 1 has no listener, so the connection is refused straight away.
    const result = await runInstallAsync(home, [
      '--local-endpoint',
      'http://127.0.0.1:1',
    ]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--local-model/);
    assert.deepEqual(fs.readdirSync(home), []);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
