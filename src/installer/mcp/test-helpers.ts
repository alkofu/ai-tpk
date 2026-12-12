import { after } from 'node:test';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';

// ---------------------------------------------------------------------------
// Shared temp directory — cleaned up after all tests in the importing file
// complete
// ---------------------------------------------------------------------------

export const tmpDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'ai-tpk-mcp-test-'),
);

after(() => {
  fs.rmSync(tmpDir, { recursive: true });
});

// ---------------------------------------------------------------------------
// Helpers for registration and cleanup tests
// ---------------------------------------------------------------------------

/**
 * Creates a fake homedir with the necessary directory structure.
 * Returns the path to the fake homedir.
 */
export function makeFakeHome(): string {
  const fakeHome = fs.mkdtempSync(path.join(tmpDir, 'home-gh-'));
  fs.mkdirSync(path.join(fakeHome, '.config', 'tpk'), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, '.claude', 'wrappers'), { recursive: true });
  return fakeHome;
}

/** Creates a settings.json with an allowedTools array (and optional extra tools). */
export function writeSettings(
  fakeHome: string,
  allowedTools: string[],
  extra: Record<string, unknown> = {},
): string {
  const settingsPath = path.join(fakeHome, '.claude', 'settings.json');
  const content = { allowedTools, ...extra };
  fs.writeFileSync(
    settingsPath,
    JSON.stringify(content, null, 2) + '\n',
    'utf8',
  );
  return settingsPath;
}

export function readSettings(fakeHome: string): Record<string, unknown> {
  const settingsPath = path.join(fakeHome, '.claude', 'settings.json');
  return JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<
    string,
    unknown
  >;
}

/**
 * Captured spawn call record. Functions that run commands accept a `spawnFn`
 * override, so tests pass a stub that records calls instead of running them.
 */
export interface SpawnCall {
  cmd: string;
  args: string[];
}

/** Stub that always throws — used to assert error-tolerance. */
export function alwaysThrowStub(_cmd: string, _args: string[]): void {
  throw new Error('command failed');
}

/** No-op stub — used in tests that only check thrown errors and don't need call capture. */
export function noOpStub(_cmd: string, _args: string[]): void {
  // intentionally empty
}

/** Writes ~/.claude.json with the given user-scope MCP servers. */
export function writeClaudeJson(
  fakeHome: string,
  mcpServers: Record<string, unknown>,
): void {
  fs.writeFileSync(
    path.join(fakeHome, '.claude.json'),
    JSON.stringify({ mcpServers }),
    'utf8',
  );
}
