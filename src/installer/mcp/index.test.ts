import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { addMcpServer, warnIfPrereqMissing } from './index.js';
import { alwaysThrowStub, tmpDir, type SpawnCall } from './test-helpers.js';

function withCapturedLog<T>(fn: () => T): { result: T; logLines: string[] } {
  const originalLog = console.log;
  const logLines: string[] = [];
  console.log = (...args: unknown[]) => logLines.push(args.join(' '));
  try {
    return { result: fn(), logLines };
  } finally {
    console.log = originalLog;
  }
}

const commandServer = {
  name: 'kubernetes',
  scope: 'user' as const,
  transport: 'stdio' as const,
  command: 'kubectl',
  args: ['mcp', 'serve'],
};

// ---------------------------------------------------------------------------
// warnIfPrereqMissing
// ---------------------------------------------------------------------------

describe('warnIfPrereqMissing', () => {
  it('warns when the prereq file does not exist', () => {
    const missing = path.join(tmpDir, 'does-not-exist');
    const warnings: string[] = [];

    warnIfPrereqMissing({ ...commandServer, prereq: missing }, (msg) =>
      warnings.push(msg),
    );

    assert.strictEqual(warnings.length, 1);
    assert.ok(warnings[0]!.includes(missing));
    assert.ok(
      warnings[0]!.includes(
        'kubernetes MCP will fail until this file is created',
      ),
    );
  });

  it('is silent when the prereq file exists', () => {
    const present = path.join(tmpDir, 'prereq-present');
    fs.writeFileSync(present, '');
    const warnings: string[] = [];

    warnIfPrereqMissing({ ...commandServer, prereq: present }, (msg) =>
      warnings.push(msg),
    );

    assert.strictEqual(warnings.length, 0);
  });

  it('is silent when no prereq is configured', () => {
    const warnings: string[] = [];

    warnIfPrereqMissing(commandServer, (msg) => warnings.push(msg));

    assert.strictEqual(warnings.length, 0);
  });
});

// ---------------------------------------------------------------------------
// addMcpServer
// ---------------------------------------------------------------------------

describe('addMcpServer', () => {
  it('returns true, runs `claude mcp add`, and logs success', () => {
    const calls: SpawnCall[] = [];
    const stub = (cmd: string, args: string[]) => {
      calls.push({ cmd, args });
    };

    const { result, logLines } = withCapturedLog(() =>
      addMcpServer(commandServer, tmpDir, stub),
    );

    assert.strictEqual(result, true);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0]!.cmd, 'claude');
    assert.deepStrictEqual(calls[0]!.args, [
      'mcp',
      'add',
      '-s',
      'user',
      '-t',
      'stdio',
      '--',
      'kubernetes',
      'kubectl',
      'mcp',
      'serve',
    ]);
    assert.ok(
      logLines.some((l) => l.includes("MCP server 'kubernetes' added")),
      `expected added log, got: ${logLines.join(', ')}`,
    );
  });

  it('returns false and logs failure when the add throws', () => {
    const { result, logLines } = withCapturedLog(() =>
      addMcpServer(commandServer, tmpDir, alwaysThrowStub),
    );

    assert.strictEqual(result, false);
    assert.ok(
      logLines.some((l) => l.includes("Failed to add MCP server 'kubernetes'")),
      `expected failure log, got: ${logLines.join(', ')}`,
    );
  });

  it('warns on a missing prereq but still adds the server', () => {
    const missing = path.join(tmpDir, 'missing-prereq');
    const calls: SpawnCall[] = [];
    const warnings: string[] = [];
    const stub = (cmd: string, args: string[]) => {
      calls.push({ cmd, args });
    };

    const { result } = withCapturedLog(() =>
      addMcpServer({ ...commandServer, prereq: missing }, tmpDir, stub, (msg) =>
        warnings.push(msg),
      ),
    );

    assert.strictEqual(result, true);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(warnings.length, 1);
  });
});
