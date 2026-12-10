// Install smoke test: runs the real ./install.sh against a throwaway HOME and
// checks that everything it installs is self-contained, i.e. nothing under the
// destination points back into the repository checkout.
//
// Not named *.test.ts on purpose: it needs the built bundles in dist/, so it is
// run by `pnpm run test:install` (which builds first) rather than `pnpm test`.

import { spawnSync } from 'node:child_process';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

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

test('install.sh installs self-contained artifacts into an empty HOME', () => {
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

    const result = spawnSync('bash', [path.join(repoRoot, 'install.sh')], {
      cwd: scratch,
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: home,
        PATH: `${stubBin}${path.delimiter}${process.env['PATH'] ?? ''}`,
      },
    });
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
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
