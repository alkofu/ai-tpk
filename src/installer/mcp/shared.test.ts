import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  assertWrappersDirNotWorldWritable,
  warnShadowedUserServers,
} from './shared.js';
import { makeFakeHome } from './test-helpers.js';

// ---------------------------------------------------------------------------
// assertWrappersDirNotWorldWritable
// ---------------------------------------------------------------------------

describe('assertWrappersDirNotWorldWritable', () => {
  it('is silent when wrappers dir mode is 0755', () => {
    const fakeHome = makeFakeHome();
    const wrappersDir = path.join(fakeHome, '.claude', 'wrappers');
    fs.chmodSync(wrappersDir, 0o755);

    const warnings: string[] = [];
    assertWrappersDirNotWorldWritable(fakeHome, (msg) => warnings.push(msg));

    assert.strictEqual(warnings.length, 0);
  });

  it('prints warning when wrappers dir mode is 0775 (group-writable)', () => {
    const fakeHome = makeFakeHome();
    const wrappersDir = path.join(fakeHome, '.claude', 'wrappers');
    fs.chmodSync(wrappersDir, 0o775);

    const warnings: string[] = [];
    assertWrappersDirNotWorldWritable(fakeHome, (msg) => warnings.push(msg));

    assert.ok(warnings.length > 0, 'expected at least one warning');
    assert.ok(
      warnings.some((w) => w.includes('wrappers')),
      `expected 'wrappers' in warning, got: ${warnings.join(', ')}`,
    );
  });

  it('prints warning when wrappers dir mode is 0777 (world-writable)', () => {
    const fakeHome = makeFakeHome();
    const wrappersDir = path.join(fakeHome, '.claude', 'wrappers');
    fs.chmodSync(wrappersDir, 0o777);

    const warnings: string[] = [];
    assertWrappersDirNotWorldWritable(fakeHome, (msg) => warnings.push(msg));

    assert.ok(warnings.length > 0, 'expected at least one warning');
  });
});

// ---------------------------------------------------------------------------
// warnShadowedUserServers
// ---------------------------------------------------------------------------

function writeClaudeState(fakeHome: string, state: unknown): void {
  fs.writeFileSync(
    path.join(fakeHome, '.claude.json'),
    typeof state === 'string' ? state : JSON.stringify(state),
    'utf8',
  );
}

describe('warnShadowedUserServers', () => {
  it('reports each local-scope server that shares a name, and only those', () => {
    const fakeHome = makeFakeHome();
    writeClaudeState(fakeHome, {
      mcpServers: { playwright: { command: 'user-scope' } },
      projects: {
        '/work/app': { mcpServers: { playwright: {}, other: {} } },
        '/work/lib': { mcpServers: {} },
        '/work/old': {},
        '/work/site': { mcpServers: { kubernetes: {} } },
      },
    });

    const warnings: string[] = [];
    const found = warnShadowedUserServers(
      ['playwright', 'kubernetes'],
      fakeHome,
      (msg) => warnings.push(msg),
    );

    assert.deepStrictEqual(found, [
      '/work/app: playwright',
      '/work/site: kubernetes',
    ]);
    assert.strictEqual(warnings.length, 1);
    assert.ok(warnings[0]?.includes('/work/app: playwright'));
    assert.ok(warnings[0]?.includes('claude mcp remove -s local'));
  });

  it('is silent when no project defines a matching server', () => {
    const fakeHome = makeFakeHome();
    writeClaudeState(fakeHome, {
      projects: { '/work/app': { mcpServers: { other: {} } } },
    });

    const warnings: string[] = [];
    const found = warnShadowedUserServers(['playwright'], fakeHome, (msg) =>
      warnings.push(msg),
    );

    assert.deepStrictEqual(found, []);
    assert.strictEqual(warnings.length, 0);
  });

  it('skips a missing or malformed ~/.claude.json without warning', () => {
    const missing = makeFakeHome();
    const malformed = makeFakeHome();
    writeClaudeState(malformed, 'not-valid-json');

    const warnings: string[] = [];
    for (const home of [missing, malformed]) {
      assert.deepStrictEqual(
        warnShadowedUserServers(['playwright'], home, (msg) =>
          warnings.push(msg),
        ),
        [],
      );
    }
    assert.strictEqual(warnings.length, 0);
  });
});
