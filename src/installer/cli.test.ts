import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from './cli.js';

class ExitSentinel extends Error {
  constructor(public readonly code: number) {
    super(`process.exit(${code})`);
  }
}

afterEach(() => {
  mock.restoreAll();
});

describe('parseArgs', () => {
  it('returns without error when no args given', () => {
    const result = parseArgs([]);
    assert.deepStrictEqual(result, { targetAgent: 'claude', profile: 'full' });
  });

  it("returns targetAgent: 'claude' when --target-agent claude is passed", () => {
    const result = parseArgs(['--target-agent', 'claude']);
    assert.deepStrictEqual(result, { targetAgent: 'claude', profile: 'full' });
  });

  it("returns profile: 'lite' when --profile lite is passed", () => {
    const result = parseArgs(['--profile', 'lite']);
    assert.deepStrictEqual(result, { targetAgent: 'claude', profile: 'lite' });
  });

  it('exits 1 when --profile is missing a value', () => {
    mock.method(process, 'exit', (code: number) => {
      throw new ExitSentinel(code);
    });
    const calls: string[] = [];
    mock.method(process.stderr, 'write', (chunk: string) => {
      calls.push(chunk);
      return true;
    });
    assert.throws(
      () => parseArgs(['--profile']),
      (err: unknown) => err instanceof ExitSentinel && err.code === 1,
    );
    assert.ok(calls.some((c) => c.includes('--profile requires a value')));
  });

  it('exits 1 when --profile has an unknown value', () => {
    mock.method(process, 'exit', (code: number) => {
      throw new ExitSentinel(code);
    });
    const calls: string[] = [];
    mock.method(process.stderr, 'write', (chunk: string) => {
      calls.push(chunk);
      return true;
    });
    assert.throws(
      () => parseArgs(['--profile', 'tiny']),
      (err: unknown) => err instanceof ExitSentinel && err.code === 1,
    );
    assert.ok(calls.some((c) => c.includes("Invalid --profile value 'tiny'")));
  });

  it('defaults the endpoint when only --local-model is passed', () => {
    const result = parseArgs(['--local-model', 'local-model:latest']);
    assert.deepStrictEqual(result.localModel, {
      endpoint: 'http://localhost:11434',
      model: 'local-model:latest',
    });
  });

  it('leaves the model to be detected when only --local-endpoint is passed', () => {
    const result = parseArgs(['--local-endpoint', 'http://gpu-box:11434']);
    assert.deepStrictEqual(result.localModel, {
      endpoint: 'http://gpu-box:11434',
    });
  });

  it('returns localModel when both local options are passed', () => {
    const result = parseArgs([
      '--local-endpoint',
      'http://localhost:11434',
      '--local-model',
      'local-model:latest',
    ]);
    assert.deepStrictEqual(result, {
      targetAgent: 'claude',
      profile: 'full',
      localModel: {
        endpoint: 'http://localhost:11434',
        model: 'local-model:latest',
      },
    });
  });

  for (const [name, args, message] of [
    [
      '--local-endpoint is not an http(s) URL',
      ['--local-endpoint', 'localhost:11434', '--local-model', 'm'],
      'Invalid --local-endpoint value',
    ],
    [
      '--local-endpoint is not a URL at all',
      ['--local-endpoint', 'not a url', '--local-model', 'm'],
      'Invalid --local-endpoint value',
    ],
    [
      '--local-model contains whitespace',
      ['--local-endpoint', 'http://localhost:11434', '--local-model', 'a b'],
      'Invalid --local-model value',
    ],
    ['--local-model is missing a value', ['--local-model'], 'requires a value'],
  ] as const) {
    it(`exits 1 when ${name}`, () => {
      mock.method(process, 'exit', (code: number) => {
        throw new ExitSentinel(code);
      });
      const calls: string[] = [];
      mock.method(process.stderr, 'write', (chunk: string) => {
        calls.push(chunk);
        return true;
      });
      assert.throws(
        () => parseArgs([...args]),
        (err: unknown) => err instanceof ExitSentinel && err.code === 1,
      );
      assert.ok(calls.some((c) => c.includes(message)));
    });
  }

  it('exits 1 when --target-agent is missing a value', () => {
    mock.method(process, 'exit', (code: number) => {
      throw new ExitSentinel(code);
    });
    const calls: string[] = [];
    mock.method(process.stderr, 'write', (chunk: string) => {
      calls.push(chunk);
      return true;
    });
    assert.throws(
      () => parseArgs(['--target-agent']),
      (err: unknown) => err instanceof ExitSentinel && err.code === 1,
    );
    assert.ok(calls.some((c) => c.includes('--target-agent requires a value')));
  });

  it('exits 1 when --target-agent value is not in the valid list', () => {
    mock.method(process, 'exit', (code: number) => {
      throw new ExitSentinel(code);
    });
    const calls: string[] = [];
    mock.method(process.stderr, 'write', (chunk: string) => {
      calls.push(chunk);
      return true;
    });
    assert.throws(
      () => parseArgs(['--target-agent', 'bogus']),
      (err: unknown) => err instanceof ExitSentinel && err.code === 1,
    );
    assert.ok(calls.some((c) => c.includes('bogus') && c.includes('claude')));
  });

  it('exits 1 when --target-agent value starts with --', () => {
    mock.method(process, 'exit', (code: number) => {
      throw new ExitSentinel(code);
    });
    const calls: string[] = [];
    mock.method(process.stderr, 'write', (chunk: string) => {
      calls.push(chunk);
      return true;
    });
    assert.throws(
      () => parseArgs(['--target-agent', '--help']),
      (err: unknown) => err instanceof ExitSentinel && err.code === 1,
    );
    assert.ok(calls.some((c) => c.includes('--target-agent requires a value')));
  });

  it('exits 1 on unknown flag', () => {
    mock.method(process, 'exit', (code: number) => {
      throw new ExitSentinel(code);
    });
    assert.throws(
      () => parseArgs(['--bogus']),
      (err: unknown) => err instanceof ExitSentinel && err.code === 1,
    );
  });

  it('exits 0 on --help', () => {
    mock.method(process, 'exit', (code: number) => {
      throw new ExitSentinel(code);
    });
    // Also mock console.log to suppress output during tests
    mock.method(console, 'log', () => {});
    assert.throws(
      () => parseArgs(['--help']),
      (err: unknown) => err instanceof ExitSentinel && err.code === 0,
    );
  });

  it('exits 0 on -h alias', () => {
    mock.method(process, 'exit', (code: number) => {
      throw new ExitSentinel(code);
    });
    mock.method(console, 'log', () => {});
    assert.throws(
      () => parseArgs(['-h']),
      (err: unknown) => err instanceof ExitSentinel && err.code === 0,
    );
  });
});
