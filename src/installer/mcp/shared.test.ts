import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { assertWrappersDirNotWorldWritable } from './shared.js';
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
