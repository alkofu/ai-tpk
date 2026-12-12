import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {
  expandVars,
  loadMcpServers,
  buildAddArgs,
  computeConfigSignature,
  readStamps,
  writeStamps,
  removeGithubWrapperServers,
  removeLegacyGithubRegistration,
  assertWrappersDirNotWorldWritable,
  removeLegacyGrafanaRegistration,
  loadGrafanaViewerClusters,
  registerGrafanaClusters,
  removeStaleGrafanaRegistrations,
  updateGrafanaAllowList,
  expandGrafanaAgentTools,
  updateGrafanaAgentTools,
  removeLegacyArgoCdRegistration,
  loadArgoCdClusters,
  registerArgoCdClusters,
  removeStaleArgoCdRegistrations,
  updateArgoCdAllowList,
  installSlackPlugin,
  loadSlackConfig,
  registerSlackMcpServer,
  installSlack,
} from './mcp.js';

// ---------------------------------------------------------------------------
// Shared temp directory — cleaned up after all tests complete
// ---------------------------------------------------------------------------

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tpk-mcp-test-'));

after(() => {
  fs.rmSync(tmpDir, { recursive: true });
});

// ---------------------------------------------------------------------------
// Helper: write a minimal mcp-servers.json to a temp repo root and return the
// path to that root directory.
// ---------------------------------------------------------------------------

function writeMcpFile(servers: unknown[]): string {
  const repoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-'));
  fs.mkdirSync(path.join(repoRoot, 'src/mcp'), { recursive: true });
  fs.writeFileSync(
    path.join(repoRoot, 'src/mcp/mcp-servers.json'),
    JSON.stringify({ servers }),
    'utf8',
  );
  return repoRoot;
}

// ---------------------------------------------------------------------------
// expandVars
// ---------------------------------------------------------------------------

describe('expandVars', () => {
  it('expands $HOME', () => {
    const home = os.homedir();
    assert.strictEqual(expandVars('$HOME/.config'), `${home}/.config`);
  });

  it('expands ${HOME}', () => {
    const home = os.homedir();
    assert.strictEqual(expandVars('${HOME}/.config'), `${home}/.config`);
  });

  it('expands $USER', () => {
    const user = os.userInfo().username;
    assert.strictEqual(expandVars('hello-$USER'), `hello-${user}`);
  });

  it('expands ${USER}', () => {
    const user = os.userInfo().username;
    assert.strictEqual(expandVars('${USER}-name'), `${user}-name`);
  });

  it('does not expand arbitrary env vars like $GRAFANA_URL', () => {
    const original = '$GRAFANA_URL';
    assert.strictEqual(expandVars(original), original);
  });

  it('leaves a string with no vars unchanged', () => {
    assert.strictEqual(expandVars('no-vars-here'), 'no-vars-here');
  });
});

// ---------------------------------------------------------------------------
// loadMcpServers — validation
// ---------------------------------------------------------------------------

describe('loadMcpServers', () => {
  it('returns [] when mcp-servers.json does not exist', () => {
    const repoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-empty-'));
    const result = loadMcpServers(repoRoot);
    assert.deepStrictEqual(result, []);
  });

  it('loads a valid command-based entry (no wrapper)', () => {
    const repoRoot = writeMcpFile([
      {
        name: 'kubernetes',
        scope: 'user',
        transport: 'stdio',
        command: 'kubectl',
        args: ['mcp', 'serve'],
      },
    ]);
    const servers = loadMcpServers(repoRoot);
    assert.strictEqual(servers.length, 1);
    assert.strictEqual(servers[0]?.name, 'kubernetes');
  });

  it('loads a valid wrapper-based entry (no command)', () => {
    const repoRoot = writeMcpFile([
      {
        name: 'grafana',
        scope: 'user',
        transport: 'stdio',
        wrapper: 'wrappers/mcp-grafana.sh',
      },
    ]);
    const servers = loadMcpServers(repoRoot);
    assert.strictEqual(servers.length, 1);
    assert.strictEqual(servers[0]?.name, 'grafana');
  });

  it('throws when entry has both wrapper and command', () => {
    const repoRoot = writeMcpFile([
      {
        name: 'bad-server',
        scope: 'user',
        transport: 'stdio',
        command: 'some-cmd',
        wrapper: 'wrappers/some.sh',
      },
    ]);
    assert.throws(
      () => loadMcpServers(repoRoot),
      (err: unknown) =>
        err instanceof Error && err.message.includes('must not have both'),
    );
  });

  it('throws when entry has neither wrapper nor command', () => {
    const repoRoot = writeMcpFile([
      {
        name: 'bad-server',
        scope: 'user',
        transport: 'stdio',
      },
    ]);
    assert.throws(
      () => loadMcpServers(repoRoot),
      (err: unknown) =>
        err instanceof Error && err.message.includes('must have either'),
    );
  });

  it('throws on invalid scope', () => {
    const repoRoot = writeMcpFile([
      {
        name: 'bad-scope',
        scope: 'global',
        transport: 'stdio',
        command: 'some-cmd',
      },
    ]);
    assert.throws(
      () => loadMcpServers(repoRoot),
      (err: unknown) =>
        err instanceof Error && err.message.includes('invalid scope'),
    );
  });

  it('throws on invalid transport', () => {
    const repoRoot = writeMcpFile([
      {
        name: 'bad-transport',
        scope: 'user',
        transport: 'websocket',
        command: 'some-cmd',
      },
    ]);
    assert.throws(
      () => loadMcpServers(repoRoot),
      (err: unknown) =>
        err instanceof Error && err.message.includes('invalid transport'),
    );
  });
});

// ---------------------------------------------------------------------------
// buildAddArgs — wrapper-based servers
// ---------------------------------------------------------------------------

describe('buildAddArgs — wrapper-based server', () => {
  it('returns correct args with absolute wrapper path and no -e flags when wrapper file exists', () => {
    // Create a real wrapper file so statSync succeeds
    const repoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-wrapper-'));
    const fakeHomedir = fs.mkdtempSync(path.join(tmpDir, 'home-wrapper-'));
    const wrappersDir = path.join(fakeHomedir, '.claude', 'wrappers');
    fs.mkdirSync(wrappersDir, { recursive: true });
    const wrapperFile = path.join(wrappersDir, 'mcp-grafana.sh');
    fs.writeFileSync(
      wrapperFile,
      '#!/usr/bin/env bash\nexec uvx mcp-grafana\n',
    );

    const server = {
      name: 'grafana',
      scope: 'user' as const,
      transport: 'stdio' as const,
      wrapper: 'wrappers/mcp-grafana.sh',
    };

    const args = buildAddArgs(server, repoRoot, fakeHomedir);

    const expectedWrapperPath = path.join(
      fakeHomedir,
      '.claude',
      'wrappers/mcp-grafana.sh',
    );
    assert.deepStrictEqual(args, [
      '-s',
      'user',
      '-t',
      'stdio',
      '--',
      'grafana',
      expectedWrapperPath,
    ]);

    // Must not contain any -e flags
    assert.ok(
      !args.includes('-e'),
      'wrapper-based args must not contain -e flags',
    );
  });

  it('throws with descriptive error when wrapper file does not exist', () => {
    const repoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-missing-'));
    const fakeHomedir = fs.mkdtempSync(path.join(tmpDir, 'home-missing-'));

    const server = {
      name: 'grafana',
      scope: 'user' as const,
      transport: 'stdio' as const,
      wrapper: 'wrappers/mcp-grafana.sh',
    };

    const expectedWrapperPath = path.join(
      fakeHomedir,
      '.claude',
      'wrappers/mcp-grafana.sh',
    );

    assert.throws(
      () => buildAddArgs(server, repoRoot, fakeHomedir),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.ok(
          err.message.includes('Wrapper script not found'),
          `expected "Wrapper script not found" in: ${err.message}`,
        );
        assert.ok(
          err.message.includes(expectedWrapperPath),
          `expected path "${expectedWrapperPath}" in: ${err.message}`,
        );
        assert.ok(
          err.message.includes('grafana'),
          `expected server name "grafana" in: ${err.message}`,
        );
        return true;
      },
    );
  });

  it('resolves user-scope wrapper against homedir/.claude/ instead of repoRoot', () => {
    const repoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-user-scope-'));
    const fakeHomedir = fs.mkdtempSync(path.join(tmpDir, 'home-user-scope-'));
    const wrappersDir = path.join(fakeHomedir, '.claude', 'wrappers');
    fs.mkdirSync(wrappersDir, { recursive: true });
    fs.writeFileSync(
      path.join(wrappersDir, 'mcp-test.sh'),
      '#!/usr/bin/env bash\nexec echo test\n',
    );

    const server = {
      name: 'test-server',
      scope: 'user' as const,
      transport: 'stdio' as const,
      wrapper: 'wrappers/mcp-test.sh',
    };

    const args = buildAddArgs(server, repoRoot, fakeHomedir);

    const expectedWrapperPath = path.join(
      fakeHomedir,
      '.claude',
      'wrappers/mcp-test.sh',
    );
    assert.ok(
      args.includes(expectedWrapperPath),
      `expected args to contain "${expectedWrapperPath}", got: ${JSON.stringify(args)}`,
    );
  });

  it('resolves project-scope wrapper against repoRoot', () => {
    const fakeRepoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-proj-scope-'));
    const wrappersDir = path.join(fakeRepoRoot, 'wrappers');
    fs.mkdirSync(wrappersDir);
    fs.writeFileSync(
      path.join(wrappersDir, 'some.sh'),
      '#!/usr/bin/env bash\nexec echo some\n',
    );

    const server = {
      name: 'some-server',
      scope: 'project' as const,
      transport: 'stdio' as const,
      wrapper: 'wrappers/some.sh',
    };

    const args = buildAddArgs(server, fakeRepoRoot);

    const expectedWrapperPath = path.join(fakeRepoRoot, 'wrappers/some.sh');
    assert.ok(
      args.includes(expectedWrapperPath),
      `expected args to contain "${expectedWrapperPath}", got: ${JSON.stringify(args)}`,
    );
  });
});

// ---------------------------------------------------------------------------
// buildAddArgs — command-based servers
// ---------------------------------------------------------------------------

describe('buildAddArgs — command-based server', () => {
  it('returns correct args with -e flags and command', () => {
    const repoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-cmd-'));

    const server = {
      name: 'kubernetes',
      scope: 'user' as const,
      transport: 'stdio' as const,
      command: 'kubectl',
      args: ['mcp', 'serve'],
      env: {
        KUBECONFIG: '/home/user/.kube/config',
      },
    };

    const args = buildAddArgs(server, repoRoot);

    assert.deepStrictEqual(args, [
      '-s',
      'user',
      '-t',
      'stdio',
      '-e',
      'KUBECONFIG=/home/user/.kube/config',
      '--',
      'kubernetes',
      'kubectl',
      'mcp',
      'serve',
    ]);
  });

  it('expands $HOME in env values', () => {
    const home = os.homedir();
    const repoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-home-'));

    const server = {
      name: 'mytool',
      scope: 'user' as const,
      transport: 'stdio' as const,
      command: 'mytool',
      env: {
        CONFIG: '$HOME/.config/mytool',
      },
    };

    const args = buildAddArgs(server, repoRoot);

    const envFlag = args.find((a) => a.startsWith('CONFIG='));
    assert.ok(envFlag !== undefined, 'should have CONFIG= env flag');
    assert.strictEqual(envFlag, `CONFIG=${home}/.config/mytool`);
  });

  it('appends args after the command', () => {
    const repoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-args-'));

    const server = {
      name: 'cloudwatch',
      scope: 'user' as const,
      transport: 'stdio' as const,
      command: 'uvx',
      args: ['awslabs.cloudwatch-mcp-server@0.0.19'],
    };

    const args = buildAddArgs(server, repoRoot);

    // Command and args appear after "--"
    const separatorIndex = args.indexOf('--');
    assert.ok(separatorIndex !== -1, 'args must contain "--" separator');
    const afterSep = args.slice(separatorIndex + 1);
    assert.deepStrictEqual(afterSep, [
      'cloudwatch',
      'uvx',
      'awslabs.cloudwatch-mcp-server@0.0.19',
    ]);
  });

  it('handles a server with no env and no args', () => {
    const repoRoot = fs.mkdtempSync(path.join(tmpDir, 'repo-noenv-'));

    const server = {
      name: 'simple',
      scope: 'project' as const,
      transport: 'sse' as const,
      command: 'simple-cmd',
    };

    const args = buildAddArgs(server, repoRoot);

    assert.deepStrictEqual(args, [
      '-s',
      'project',
      '-t',
      'sse',
      '--',
      'simple',
      'simple-cmd',
    ]);
  });
});

// ---------------------------------------------------------------------------
// computeConfigSignature
// ---------------------------------------------------------------------------

describe('computeConfigSignature', () => {
  const baseServer = {
    name: 'grafana',
    scope: 'user' as const,
    transport: 'stdio' as const,
    wrapper: 'wrappers/mcp-grafana.sh',
  };
  const repoRoot = '/tmp/fake-repo';
  const fakeHomedir = '/tmp/fake-home';

  it('produces identical signatures for identical inputs', () => {
    const sig1 = computeConfigSignature(baseServer, repoRoot, fakeHomedir);
    const sig2 = computeConfigSignature(baseServer, repoRoot, fakeHomedir);
    assert.strictEqual(sig1, sig2);
  });

  it('produces different signatures when wrapper path changes', () => {
    const other = { ...baseServer, wrapper: 'wrappers/mcp-other.sh' };
    const sig1 = computeConfigSignature(baseServer, repoRoot, fakeHomedir);
    const sig2 = computeConfigSignature(other, repoRoot, fakeHomedir);
    assert.notStrictEqual(sig1, sig2);
  });

  it('produces different signatures when transport changes', () => {
    const other = { ...baseServer, transport: 'sse' as const };
    const sig1 = computeConfigSignature(baseServer, repoRoot, fakeHomedir);
    const sig2 = computeConfigSignature(other, repoRoot, fakeHomedir);
    assert.notStrictEqual(sig1, sig2);
  });

  it('produces different signatures when scope changes', () => {
    const other = { ...baseServer, scope: 'project' as const };
    const sig1 = computeConfigSignature(baseServer, repoRoot, fakeHomedir);
    const sig2 = computeConfigSignature(other, repoRoot, fakeHomedir);
    assert.notStrictEqual(sig1, sig2);
  });

  it('resolves user-scope wrapper against homedir', () => {
    const localHome = '/custom/home';
    const sig = computeConfigSignature(baseServer, repoRoot, localHome);
    const expectedPath = path.join(
      localHome,
      '.claude',
      'wrappers/mcp-grafana.sh',
    );
    assert.ok(
      sig.includes(expectedPath),
      `expected signature to contain "${expectedPath}", got: ${sig}`,
    );
  });

  it('throws when server has no wrapper field', () => {
    const commandServer = {
      name: 'kubernetes',
      scope: 'user' as const,
      transport: 'stdio' as const,
      command: 'kubectl',
    };
    assert.throws(() => computeConfigSignature(commandServer, repoRoot));
  });
});

// ---------------------------------------------------------------------------
// readStamps
// ---------------------------------------------------------------------------

describe('readStamps', () => {
  it('returns empty object when file does not exist', () => {
    const nonexistent = path.join(tmpDir, 'no-such-stamps.json');
    const result = readStamps(nonexistent);
    assert.deepStrictEqual(result, {});
  });

  it('returns parsed stamps from valid JSON file', () => {
    const stampsPath = path.join(tmpDir, 'valid-stamps.json');
    const stamps = {
      grafana: '{"name":"grafana"}',
      kubernetes: '{"name":"k8s"}',
    };
    fs.writeFileSync(stampsPath, JSON.stringify(stamps), 'utf8');
    const result = readStamps(stampsPath);
    assert.deepStrictEqual(result, stamps);
  });

  it('returns empty object and does not throw on corrupted JSON', () => {
    const stampsPath = path.join(tmpDir, 'corrupt-stamps.json');
    fs.writeFileSync(stampsPath, 'not valid json {{{', 'utf8');
    const result = readStamps(stampsPath);
    assert.deepStrictEqual(result, {});
  });
});

// ---------------------------------------------------------------------------
// writeStamps
// ---------------------------------------------------------------------------

describe('writeStamps', () => {
  it('writes stamps to disk as pretty JSON', () => {
    const stampsPath = path.join(tmpDir, 'written-stamps.json');
    const stamps = { grafana: 'sig1', kubernetes: 'sig2' };
    writeStamps(stampsPath, stamps);
    const written = fs.readFileSync(stampsPath, 'utf8');
    assert.strictEqual(written, JSON.stringify(stamps, null, 2));
  });

  it('does not throw when path is unwritable', () => {
    const stampsPath = path.join(tmpDir, 'no', 'such', 'dir', 'stamps.json');
    assert.doesNotThrow(() => writeStamps(stampsPath, { key: 'value' }));
  });
});

// ---------------------------------------------------------------------------
// Helpers for registration and cleanup tests
// ---------------------------------------------------------------------------

/**
 * Creates a fake homedir with the necessary directory structure.
 * Returns the path to the fake homedir.
 */
function makeFakeHome(): string {
  const fakeHome = fs.mkdtempSync(path.join(tmpDir, 'home-gh-'));
  fs.mkdirSync(path.join(fakeHome, '.config', 'tpk'), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, '.claude', 'wrappers'), { recursive: true });
  return fakeHome;
}

/** Creates a settings.json with an allowedTools array (and optional extra tools). */
function writeSettings(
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

function readSettings(fakeHome: string): Record<string, unknown> {
  const settingsPath = path.join(fakeHome, '.claude', 'settings.json');
  return JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<
    string,
    unknown
  >;
}

/** Captured spawnSync call record. */
interface SpawnCall {
  cmd: string;
  args: string[];
}

/**
 * Replaces execFileSync with a stub that records calls and optionally
 * throws on certain command patterns. Returns the call log and a restore fn.
 *
 * The stub is injected via the module-level override pattern: we monkey-patch
 * the `child_process` module's execFileSync by temporarily replacing it on
 * the mcp module's internal binding. Because the TypeScript source imports
 * execFileSync as a named import at module load time, we cannot replace it
 * after the fact. Instead, we pass a `spawnFn` override to functions that
 * accept it (the register* and remove* helpers accept an optional spawnFn).
 */

// ---------------------------------------------------------------------------
// removeLegacyGithubRegistration
// ---------------------------------------------------------------------------

/** Stub that always throws — used to assert error-tolerance. */
function alwaysThrowStub(_cmd: string, _args: string[]): void {
  throw new Error('command failed');
}

/** No-op stub — used in tests that only check thrown errors and don't need call capture. */
function noOpStub(_cmd: string, _args: string[]): void {
  // intentionally empty
}

describe('removeLegacyGithubRegistration', () => {
  it('invokes claude mcp remove -s user github exactly once', () => {
    const calls: SpawnCall[] = [];
    const stub = (cmd: string, args: string[]) => {
      calls.push({ cmd, args });
    };

    removeLegacyGithubRegistration(stub);

    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0], {
      cmd: 'claude',
      args: ['mcp', 'remove', '-s', 'user', 'github'],
    });
  });

  it('does not throw when the command fails (legacy registration absent)', () => {
    assert.doesNotThrow(() => removeLegacyGithubRegistration(alwaysThrowStub));
  });
});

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
// removeGithubWrapperServers
// ---------------------------------------------------------------------------

function githubWrapperPath(fakeHome: string): string {
  return path.join(fakeHome, '.claude', 'wrappers', 'mcp-github.sh');
}

/** Writes ~/.claude.json with the given user-scope MCP servers. */
function writeClaudeJson(
  fakeHome: string,
  mcpServers: Record<string, unknown>,
): void {
  fs.writeFileSync(
    path.join(fakeHome, '.claude.json'),
    JSON.stringify({ mcpServers }),
    'utf8',
  );
}

/** A server entry as `claude mcp add` stores one that launches the GitHub wrapper. */
function githubWrapperServer(fakeHome: string, key: string): unknown {
  return {
    type: 'stdio',
    command: githubWrapperPath(fakeHome),
    args: [],
    env: { GITHUB_ACCOUNT: key },
  };
}

/** Spawn stub that fails only when removing the `github-work` server. */
function failForGithubWork(_cmd: string, args: string[]): void {
  if (args.includes('github-work')) throw new Error('command failed');
}

/** Names passed to `claude mcp remove` in the recorded calls. */
function removedServerNames(calls: SpawnCall[]): string[] {
  return calls
    .filter((call) => call.cmd === 'claude' && call.args[1] === 'remove')
    .map((call) => call.args[4]!);
}

describe('removeGithubWrapperServers', () => {
  it('removes every server that launches the wrapper, whatever its name', () => {
    const fakeHome = makeFakeHome();
    writeClaudeJson(fakeHome, {
      'github-personal': githubWrapperServer(fakeHome, 'personal'),
      'github-my_account': githubWrapperServer(fakeHome, 'my_account'),
      'renamed-by-hand': githubWrapperServer(fakeHome, 'work'),
      grafana: { type: 'stdio', command: '/some/mcp-grafana.sh' },
    });

    const calls: SpawnCall[] = [];
    removeGithubWrapperServers(fakeHome, (cmd, args) =>
      calls.push({ cmd, args }),
    );

    assert.deepStrictEqual(removedServerNames(calls).toSorted(), [
      'github-my_account',
      'github-personal',
      'renamed-by-hand',
    ]);
    assert.ok(
      calls.every(
        (call) => call.args.slice(0, 4).join(' ') === 'mcp remove -s user',
      ),
      'every call must remove at user scope',
    );
  });

  it('leaves a github-* server the user registered themselves', () => {
    const fakeHome = makeFakeHome();
    writeClaudeJson(fakeHome, {
      'github-official': {
        type: 'stdio',
        command: '/usr/local/bin/github-mcp-server',
        args: ['stdio'],
      },
      github: { type: 'http', url: 'https://example.com/mcp' },
    });

    const calls: SpawnCall[] = [];
    removeGithubWrapperServers(fakeHome, (cmd, args) =>
      calls.push({ cmd, args }),
    );

    assert.deepStrictEqual(calls, []);
  });

  it('removes only the allow-list entries of the servers it removed', () => {
    const fakeHome = makeFakeHome();
    writeClaudeJson(fakeHome, {
      'github-personal': githubWrapperServer(fakeHome, 'personal'),
      'github-official': { type: 'stdio', command: '/usr/local/bin/gh-mcp' },
    });
    writeSettings(fakeHome, [
      'Bash(git *)',
      'mcp__github-personal__*',
      'mcp__github-official__*',
      'mcp__github-unregistered__*',
    ]);

    removeGithubWrapperServers(fakeHome, noOpStub);

    const tools = readSettings(fakeHome)['allowedTools'] as string[];
    assert.deepStrictEqual(tools, [
      'Bash(git *)',
      'mcp__github-official__*',
      'mcp__github-unregistered__*',
    ]);
  });

  it('keeps the allow-list entry of a server whose removal failed', () => {
    const fakeHome = makeFakeHome();
    writeClaudeJson(fakeHome, {
      'github-personal': githubWrapperServer(fakeHome, 'personal'),
      'github-work': githubWrapperServer(fakeHome, 'work'),
    });
    writeSettings(fakeHome, ['mcp__github-personal__*', 'mcp__github-work__*']);

    assert.doesNotThrow(() =>
      removeGithubWrapperServers(fakeHome, failForGithubWork),
    );

    const tools = readSettings(fakeHome)['allowedTools'] as string[];
    assert.deepStrictEqual(tools, ['mcp__github-work__*']);
  });

  it('does not touch settings.json or warn about it when no server matches', () => {
    const fakeHome = makeFakeHome();
    writeClaudeJson(fakeHome, {
      grafana: { type: 'stdio', command: '/some/mcp-grafana.sh' },
    });
    const warnings: string[] = [];

    // No settings.json exists: a rewrite attempt would warn that it is missing.
    removeGithubWrapperServers(fakeHome, noOpStub, (msg) => warnings.push(msg));

    assert.deepStrictEqual(warnings, []);
    assert.ok(
      !fs.existsSync(path.join(fakeHome, '.claude', 'settings.json')),
      'settings.json must not be created',
    );
  });

  it('deletes the installed wrapper and tolerates its absence', () => {
    const fakeHome = makeFakeHome();
    writeClaudeJson(fakeHome, {});
    fs.writeFileSync(githubWrapperPath(fakeHome), '#!/usr/bin/env bash\n');

    removeGithubWrapperServers(fakeHome, noOpStub);
    assert.ok(!fs.existsSync(githubWrapperPath(fakeHome)));

    assert.doesNotThrow(() => removeGithubWrapperServers(fakeHome, noOpStub));
  });

  it('never touches the PAT file', () => {
    const fakeHome = makeFakeHome();
    writeClaudeJson(fakeHome, {
      'github-personal': githubWrapperServer(fakeHome, 'personal'),
    });
    const patsPath = path.join(fakeHome, '.config', 'tpk', 'github-pats.json');
    fs.writeFileSync(patsPath, '{"personal":"ghp_xxx"}', 'utf8');

    removeGithubWrapperServers(fakeHome, noOpStub);

    assert.strictEqual(
      fs.readFileSync(patsPath, 'utf8'),
      '{"personal":"ghp_xxx"}',
    );
  });

  it('still deletes the wrapper when ~/.claude.json is absent', () => {
    const fakeHome = makeFakeHome();
    fs.writeFileSync(githubWrapperPath(fakeHome), '#!/usr/bin/env bash\n');
    const calls: SpawnCall[] = [];

    assert.doesNotThrow(() =>
      removeGithubWrapperServers(fakeHome, (cmd, args) =>
        calls.push({ cmd, args }),
      ),
    );

    assert.deepStrictEqual(calls, []);
    assert.ok(!fs.existsSync(githubWrapperPath(fakeHome)));
  });

  it('warns and removes nothing when ~/.claude.json is not valid JSON', () => {
    const fakeHome = makeFakeHome();
    fs.writeFileSync(path.join(fakeHome, '.claude.json'), 'not-valid-json');
    writeSettings(fakeHome, ['mcp__github-personal__*']);
    const calls: SpawnCall[] = [];
    const warnings: string[] = [];

    assert.doesNotThrow(() =>
      removeGithubWrapperServers(
        fakeHome,
        (cmd, args) => calls.push({ cmd, args }),
        (msg) => warnings.push(msg),
      ),
    );

    assert.deepStrictEqual(calls, []);
    assert.ok(
      warnings.some((w) => w.includes('invalid JSON')),
      `expected an invalid JSON warning, got: ${warnings.join(', ')}`,
    );
    assert.deepStrictEqual(readSettings(fakeHome)['allowedTools'], [
      'mcp__github-personal__*',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Grafana per-cluster support
// ---------------------------------------------------------------------------

/** Writes grafana-clusters.yaml under the fake home with the given mode. */
function writeGrafanaClusters(
  fakeHome: string,
  yamlText: string,
  mode: number = 0o600,
): string {
  const clustersPath = path.join(
    fakeHome,
    '.config',
    'tpk',
    'grafana-clusters.yaml',
  );
  fs.writeFileSync(clustersPath, yamlText, 'utf8');
  fs.chmodSync(clustersPath, mode);
  return clustersPath;
}

const SAMPLE_CLUSTERS_YAML = [
  'clusters:',
  '  - id: aws-prd-use1',
  '    url: https://prd.example.com',
  '    viewer_token: tok-prd-viewer',
  '    editor_token: tok-prd-editor',
  '  - id: aws-npr-use1',
  '    url: https://npr.example.com',
  '    viewer_token: tok-npr-viewer',
  '  - id: gcp-no-viewer',
  '    url: https://gcp.example.com',
  "    viewer_token: ''",
  '  - id: no-url',
  '    viewer_token: tok-no-url',
  '  - id: has.dot',
  '    url: https://dot.example.com',
  '    viewer_token: tok-dot',
  '  - id: aws-prd-use1',
  '    url: https://dup.example.com',
  '    viewer_token: tok-dup',
  '',
].join('\n');

const SAMPLE_TOKENS = [
  'tok-prd-viewer',
  'tok-prd-editor',
  'tok-npr-viewer',
  'tok-no-url',
  'tok-dot',
  'tok-dup',
];

describe('removeLegacyGrafanaRegistration', () => {
  it('invokes claude mcp remove -s user grafana exactly once', () => {
    const calls: SpawnCall[] = [];
    removeLegacyGrafanaRegistration((cmd, args) => calls.push({ cmd, args }));
    assert.deepStrictEqual(calls, [
      { cmd: 'claude', args: ['mcp', 'remove', '-s', 'user', 'grafana'] },
    ]);
  });

  it('does not throw when the command fails (legacy registration absent)', () => {
    assert.doesNotThrow(() => removeLegacyGrafanaRegistration(alwaysThrowStub));
  });
});

describe('loadGrafanaViewerClusters', () => {
  it('returns sorted ids of clusters with a valid id, url and viewer_token', () => {
    const fakeHome = makeFakeHome();
    writeGrafanaClusters(fakeHome, SAMPLE_CLUSTERS_YAML);
    const ids = loadGrafanaViewerClusters(fakeHome, () => {});
    assert.deepStrictEqual(ids, ['aws-npr-use1', 'aws-prd-use1']);
  });

  it('warns once per skipped cluster, naming ids but never tokens', () => {
    const fakeHome = makeFakeHome();
    writeGrafanaClusters(fakeHome, SAMPLE_CLUSTERS_YAML);
    const warnings: string[] = [];
    loadGrafanaViewerClusters(fakeHome, (m) => warnings.push(m));

    assert.strictEqual(warnings.length, 4, warnings.join('\n'));
    assert.ok(warnings.some((w) => w.includes("'gcp-no-viewer'")));
    assert.ok(warnings.some((w) => w.includes("'no-url'")));
    assert.ok(warnings.some((w) => w.includes('cluster #5')));
    assert.ok(
      warnings.some((w) => w.includes("duplicate cluster id 'aws-prd-use1'")),
    );
    for (const w of warnings) {
      for (const token of SAMPLE_TOKENS) {
        assert.ok(!w.includes(token), `token leaked into warning: ${w}`);
      }
    }
  });

  it('returns [] with a warning when the file is absent', () => {
    const fakeHome = makeFakeHome();
    const warnings: string[] = [];
    assert.deepStrictEqual(
      loadGrafanaViewerClusters(fakeHome, (m) => warnings.push(m)),
      [],
    );
    assert.ok(warnings.some((w) => w.includes('not found')));
  });

  it('warns about a non-0600 file mode but still returns the clusters', () => {
    const fakeHome = makeFakeHome();
    writeGrafanaClusters(fakeHome, SAMPLE_CLUSTERS_YAML, 0o644);
    const warnings: string[] = [];
    const ids = loadGrafanaViewerClusters(fakeHome, (m) => warnings.push(m));
    assert.deepStrictEqual(ids, ['aws-npr-use1', 'aws-prd-use1']);
    assert.ok(warnings.some((w) => w.includes('recommended mode is 0600')));
  });

  it('throws on malformed YAML without echoing file contents', () => {
    const fakeHome = makeFakeHome();
    writeGrafanaClusters(
      fakeHome,
      'clusters:\n  - id: x\n    viewer_token: "tok-secret-unterminated\n',
    );
    assert.throws(
      () => loadGrafanaViewerClusters(fakeHome, () => {}),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes('invalid YAML') &&
        !err.message.includes('tok-secret'),
    );
  });

  it('throws when the top level has no clusters list', () => {
    const fakeHome = makeFakeHome();
    writeGrafanaClusters(fakeHome, 'servers: []\n');
    assert.throws(
      () => loadGrafanaViewerClusters(fakeHome, () => {}),
      /top-level 'clusters' list/,
    );
  });
});

describe('registerGrafanaClusters', () => {
  it('registers grafana-<id> per cluster with only GRAFANA_CLUSTER env', () => {
    const fakeHome = makeFakeHome();
    const calls: SpawnCall[] = [];
    const result = registerGrafanaClusters(
      ['aws-npr-use1', 'aws-prd-use1'],
      fakeHome,
      (cmd, args) => calls.push({ cmd, args }),
    );

    const wrapperPath = path.join(
      fakeHome,
      '.claude',
      'wrappers',
      'mcp-grafana.sh',
    );
    assert.deepStrictEqual(
      calls.filter((c) => c.args[1] === 'add').map((c) => c.args),
      ['aws-npr-use1', 'aws-prd-use1'].map((id) => [
        'mcp',
        'add',
        '-s',
        'user',
        '-t',
        'stdio',
        '-e',
        `GRAFANA_CLUSTER=${id}`,
        '--',
        `grafana-${id}`,
        wrapperPath,
      ]),
    );
    // Each add is preceded by a best-effort remove of the same server.
    assert.deepStrictEqual(
      calls.filter((c) => c.args[1] === 'remove').map((c) => c.args[4]),
      ['grafana-aws-npr-use1', 'grafana-aws-prd-use1'],
    );
    assert.deepStrictEqual(result, new Set(['aws-npr-use1', 'aws-prd-use1']));
  });

  it('omits clusters whose mcp add fails from the returned set', () => {
    const fakeHome = makeFakeHome();
    const result = registerGrafanaClusters(
      ['ok', 'broken'],
      fakeHome,
      (_cmd, args) => {
        if (args[1] === 'add' && args.includes('grafana-broken')) {
          throw new Error('add failed');
        }
      },
    );
    assert.deepStrictEqual(result, new Set(['ok']));
  });
});

describe('removeStaleGrafanaRegistrations', () => {
  it('removes only grafana-<id> servers whose id is no longer desired', () => {
    const fakeHome = makeFakeHome();
    fs.writeFileSync(
      path.join(fakeHome, '.claude.json'),
      JSON.stringify({
        mcpServers: {
          grafana: { type: 'stdio' },
          'grafana-keep': { type: 'stdio' },
          'grafana-old': { type: 'stdio' },
          'github-old': { type: 'stdio' },
        },
      }),
      'utf8',
    );
    const calls: SpawnCall[] = [];
    removeStaleGrafanaRegistrations(
      new Set(['keep']),
      fakeHome,
      (cmd, args) => calls.push({ cmd, args }),
      () => {},
    );
    assert.deepStrictEqual(calls, [
      { cmd: 'claude', args: ['mcp', 'remove', '-s', 'user', 'grafana-old'] },
    ]);
  });
});

describe('updateGrafanaAllowList', () => {
  it('sets per-cluster wildcards and drops legacy and stale Grafana entries only', () => {
    const fakeHome = makeFakeHome();
    writeSettings(fakeHome, [
      'Bash(git status)',
      'mcp__grafana__search_dashboards',
      'mcp__grafana__query_loki_logs',
      'mcp__grafana-old__*',
      'mcp__grafana-keep__*',
      'mcp__github-personal__*',
    ]);
    updateGrafanaAllowList(new Set(['keep', 'new']), fakeHome, () => {});
    assert.deepStrictEqual(readSettings(fakeHome)['allowedTools'], [
      'Bash(git status)',
      'mcp__grafana-keep__*',
      'mcp__github-personal__*',
      'mcp__grafana-new__*',
    ]);
  });

  it('removes every Grafana entry when no clusters are registered', () => {
    const fakeHome = makeFakeHome();
    writeSettings(fakeHome, ['Read', 'mcp__grafana-old__*']);
    updateGrafanaAllowList(new Set(), fakeHome, () => {});
    assert.deepStrictEqual(readSettings(fakeHome)['allowedTools'], ['Read']);
  });
});

/** Builds a minimal agent file with the given frontmatter tools line. */
function agentFile(toolsLine: string, body = '\n# Agent\n'): string {
  return `---\nname: probe\n${toolsLine}\nmodel: sonnet\n---\n${body}`;
}

describe('expandGrafanaAgentTools', () => {
  it('replaces the placeholder in a quoted tools line, keeping entry order', () => {
    const input = agentFile(
      'tools: "Read, Bash, mcp__grafana__*, mcp__kubernetes__*"',
    );
    assert.strictEqual(
      expandGrafanaAgentTools(input, ['a', 'b']),
      agentFile(
        'tools: "Read, Bash, mcp__grafana-a__*, mcp__grafana-b__*, mcp__kubernetes__*"',
      ),
    );
  });

  it('removes the placeholder entirely when there are no clusters', () => {
    const input = agentFile('tools: "Read, mcp__grafana__*, Bash"');
    assert.strictEqual(
      expandGrafanaAgentTools(input, []),
      agentFile('tools: "Read, Bash"'),
    );
  });

  it('handles an unquoted tools line', () => {
    const input = agentFile('tools: Read, mcp__grafana__*');
    assert.strictEqual(
      expandGrafanaAgentTools(input, ['a']),
      agentFile('tools: Read, mcp__grafana-a__*'),
    );
  });

  it('leaves content unchanged when the placeholder is only in the body', () => {
    const input = agentFile(
      'tools: "Read, Bash"',
      '\nUse `mcp__grafana__*` tools.\n',
    );
    assert.strictEqual(expandGrafanaAgentTools(input, ['a']), input);
  });

  it('leaves content without frontmatter unchanged', () => {
    const input = 'tools: "mcp__grafana__*"\n';
    assert.strictEqual(expandGrafanaAgentTools(input, ['a']), input);
  });
});

describe('updateGrafanaAgentTools', () => {
  it('rewrites only installed agents whose tools line has the placeholder', () => {
    const fakeHome = makeFakeHome();
    const agentsDir = path.join(fakeHome, '.claude', 'agents');
    fs.mkdirSync(agentsDir, { recursive: true });
    const withPlaceholder =
      '---\nname: a\ntools: "Read, mcp__grafana__*"\n---\nbody\n';
    const without = '---\nname: b\ntools: "Read"\n---\nbody\n';
    fs.writeFileSync(path.join(agentsDir, 'a.md'), withPlaceholder, 'utf8');
    fs.writeFileSync(path.join(agentsDir, 'b.md'), without, 'utf8');
    fs.writeFileSync(
      path.join(agentsDir, 'notes.txt'),
      'mcp__grafana__*',
      'utf8',
    );

    updateGrafanaAgentTools(new Set(['z', 'y']), fakeHome);

    assert.strictEqual(
      fs.readFileSync(path.join(agentsDir, 'a.md'), 'utf8'),
      '---\nname: a\ntools: "Read, mcp__grafana-y__*, mcp__grafana-z__*"\n---\nbody\n',
    );
    assert.strictEqual(
      fs.readFileSync(path.join(agentsDir, 'b.md'), 'utf8'),
      without,
    );
    assert.strictEqual(
      fs.readFileSync(path.join(agentsDir, 'notes.txt'), 'utf8'),
      'mcp__grafana__*',
    );
  });

  it('does not throw when the agents directory is absent', () => {
    const fakeHome = makeFakeHome();
    assert.doesNotThrow(() =>
      updateGrafanaAgentTools(new Set(['a']), fakeHome),
    );
  });
});

// ---------------------------------------------------------------------------
// ArgoCD per-cluster support
// ---------------------------------------------------------------------------

/** Writes argocd-accounts.json under the fake home with the given mode. */
function writeArgoCdAccounts(
  fakeHome: string,
  jsonText: string,
  mode: number = 0o600,
): string {
  const accountsPath = path.join(
    fakeHome,
    '.config',
    'tpk',
    'argocd-accounts.json',
  );
  fs.writeFileSync(accountsPath, jsonText, 'utf8');
  fs.chmodSync(accountsPath, mode);
  return accountsPath;
}

const SAMPLE_ARGOCD_ACCOUNTS_JSON = JSON.stringify({
  'aws-prd-use1': { url: 'https://argo-prd.example.com', token: 'tok-prd' },
  'aws-npr-use1': { url: 'https://argo-npr.example.com', token: 'tok-npr' },
  'no-token': { url: 'https://argo-nt.example.com', token: '' },
  'bad-url': { url: 'argo.example.com', token: 'tok-bad-url' },
  'has.dot': { url: 'https://argo-dot.example.com', token: 'tok-dot' },
  'not-object': 'tok-not-object',
});

const SAMPLE_ARGOCD_TOKENS = [
  'tok-prd',
  'tok-npr',
  'tok-bad-url',
  'tok-dot',
  'tok-not-object',
];

describe('removeLegacyArgoCdRegistration', () => {
  it('invokes claude mcp remove -s user argocd exactly once', () => {
    const calls: SpawnCall[] = [];
    removeLegacyArgoCdRegistration((cmd, args) => calls.push({ cmd, args }));
    assert.deepStrictEqual(calls, [
      { cmd: 'claude', args: ['mcp', 'remove', '-s', 'user', 'argocd'] },
    ]);
  });

  it('does not throw when the command fails (legacy registration absent)', () => {
    assert.doesNotThrow(() => removeLegacyArgoCdRegistration(alwaysThrowStub));
  });
});

describe('loadArgoCdClusters', () => {
  it('returns sorted ids of clusters with a valid id, http(s) url and token', () => {
    const fakeHome = makeFakeHome();
    writeArgoCdAccounts(fakeHome, SAMPLE_ARGOCD_ACCOUNTS_JSON);
    assert.deepStrictEqual(
      loadArgoCdClusters(fakeHome, () => {}),
      ['aws-npr-use1', 'aws-prd-use1'],
    );
  });

  it('warns once per skipped cluster, naming ids but never tokens', () => {
    const fakeHome = makeFakeHome();
    writeArgoCdAccounts(fakeHome, SAMPLE_ARGOCD_ACCOUNTS_JSON);
    const warnings: string[] = [];
    loadArgoCdClusters(fakeHome, (m) => warnings.push(m));

    assert.strictEqual(warnings.length, 4, warnings.join('\n'));
    for (const id of ['no-token', 'bad-url', 'has.dot', 'not-object']) {
      assert.ok(
        warnings.some((w) => w.includes(`'${id}'`)),
        `expected a warning for '${id}'`,
      );
    }
    for (const w of warnings) {
      for (const token of SAMPLE_ARGOCD_TOKENS) {
        assert.ok(!w.includes(token), `token leaked into warning: ${w}`);
      }
    }
  });

  it('returns [] with a warning when the file is absent', () => {
    const fakeHome = makeFakeHome();
    const warnings: string[] = [];
    assert.deepStrictEqual(
      loadArgoCdClusters(fakeHome, (m) => warnings.push(m)),
      [],
    );
    assert.ok(warnings.some((w) => w.includes('not found')));
  });

  it('warns about a non-0600 file mode but still returns the clusters', () => {
    const fakeHome = makeFakeHome();
    writeArgoCdAccounts(fakeHome, SAMPLE_ARGOCD_ACCOUNTS_JSON, 0o644);
    const warnings: string[] = [];
    const ids = loadArgoCdClusters(fakeHome, (m) => warnings.push(m));
    assert.deepStrictEqual(ids, ['aws-npr-use1', 'aws-prd-use1']);
    assert.ok(warnings.some((w) => w.includes('recommended mode is 0600')));
  });

  it('throws on malformed JSON without echoing file contents', () => {
    const fakeHome = makeFakeHome();
    writeArgoCdAccounts(fakeHome, '{"x": {"token": "tok-secret-unterminated');
    assert.throws(
      () => loadArgoCdClusters(fakeHome, () => {}),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes('invalid JSON') &&
        !err.message.includes('tok-secret'),
    );
  });

  it('throws when the top level is not a JSON object', () => {
    const fakeHome = makeFakeHome();
    writeArgoCdAccounts(fakeHome, '[]');
    assert.throws(
      () => loadArgoCdClusters(fakeHome, () => {}),
      /must be a flat JSON object/,
    );
  });
});

describe('registerArgoCdClusters', () => {
  it('registers argocd-<id> per cluster with only ARGOCD_CLUSTER env', () => {
    const fakeHome = makeFakeHome();
    const calls: SpawnCall[] = [];
    const result = registerArgoCdClusters(
      ['aws-npr-use1', 'aws-prd-use1'],
      fakeHome,
      (cmd, args) => calls.push({ cmd, args }),
    );

    const wrapperPath = path.join(
      fakeHome,
      '.claude',
      'wrappers',
      'mcp-argocd.sh',
    );
    assert.deepStrictEqual(
      calls.filter((c) => c.args[1] === 'add').map((c) => c.args),
      ['aws-npr-use1', 'aws-prd-use1'].map((id) => [
        'mcp',
        'add',
        '-s',
        'user',
        '-t',
        'stdio',
        '-e',
        `ARGOCD_CLUSTER=${id}`,
        '--',
        `argocd-${id}`,
        wrapperPath,
      ]),
    );
    // Each add is preceded by a best-effort remove of the same server.
    assert.deepStrictEqual(
      calls.filter((c) => c.args[1] === 'remove').map((c) => c.args[4]),
      ['argocd-aws-npr-use1', 'argocd-aws-prd-use1'],
    );
    assert.deepStrictEqual(result, new Set(['aws-npr-use1', 'aws-prd-use1']));
  });

  it('omits clusters whose mcp add fails from the returned set', () => {
    const fakeHome = makeFakeHome();
    const result = registerArgoCdClusters(
      ['ok', 'broken'],
      fakeHome,
      (_cmd, args) => {
        if (args[1] === 'add' && args.includes('argocd-broken')) {
          throw new Error('add failed');
        }
      },
    );
    assert.deepStrictEqual(result, new Set(['ok']));
  });
});

describe('removeStaleArgoCdRegistrations', () => {
  it('removes only argocd-<id> servers whose id is no longer desired', () => {
    const fakeHome = makeFakeHome();
    fs.writeFileSync(
      path.join(fakeHome, '.claude.json'),
      JSON.stringify({
        mcpServers: {
          argocd: { type: 'stdio' },
          'argocd-keep': { type: 'stdio' },
          'argocd-old': { type: 'stdio' },
          'grafana-old': { type: 'stdio' },
        },
      }),
      'utf8',
    );
    const calls: SpawnCall[] = [];
    removeStaleArgoCdRegistrations(
      new Set(['keep']),
      fakeHome,
      (cmd, args) => calls.push({ cmd, args }),
      () => {},
    );
    assert.deepStrictEqual(calls, [
      { cmd: 'claude', args: ['mcp', 'remove', '-s', 'user', 'argocd-old'] },
    ]);
  });
});

describe('updateArgoCdAllowList', () => {
  it('sets per-cluster wildcards and drops legacy and stale ArgoCD entries only', () => {
    const fakeHome = makeFakeHome();
    writeSettings(fakeHome, [
      'Read',
      'mcp__argocd__list_applications',
      'mcp__argocd-old__*',
      'mcp__argocd-keep__*',
      'mcp__grafana-keep__*',
    ]);
    updateArgoCdAllowList(new Set(['keep', 'new']), fakeHome, () => {});
    assert.deepStrictEqual(readSettings(fakeHome)['allowedTools'], [
      'Read',
      'mcp__argocd-keep__*',
      'mcp__grafana-keep__*',
      'mcp__argocd-new__*',
    ]);
  });

  it('removes every ArgoCD entry when no clusters are registered', () => {
    const fakeHome = makeFakeHome();
    writeSettings(fakeHome, ['Read', 'mcp__argocd-old__*']);
    updateArgoCdAllowList(new Set(), fakeHome, () => {});
    assert.deepStrictEqual(readSettings(fakeHome)['allowedTools'], ['Read']);
  });
});

describe('installSlackPlugin', () => {
  it('installs slack from the official marketplace at user scope', () => {
    const calls: SpawnCall[] = [];
    const ok = installSlackPlugin(
      (cmd, args) => calls.push({ cmd, args }),
      () => assert.fail('must not warn on success'),
    );

    assert.equal(ok, true);
    assert.deepStrictEqual(calls, [
      {
        cmd: 'claude',
        args: [
          'plugin',
          'install',
          'slack',
          '--marketplace',
          'anthropics/claude-plugins-official',
          '-s',
          'user',
        ],
      },
    ]);
  });

  it('warns with the manual command and does not throw when the install fails', () => {
    const warnings: string[] = [];
    const ok = installSlackPlugin(
      () => {
        throw new Error('install failed');
      },
      (msg) => warnings.push(msg),
    );

    assert.equal(ok, false);
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0]!,
      /claude plugin install slack@claude-plugins-official/,
    );
  });
});

// ---------------------------------------------------------------------------
// Slack provider selection
// ---------------------------------------------------------------------------

const EXAMPLE_SLACK_URL = 'https://slack-mcp.example.com/mcp';

function writeSlackConfig(fakeHome: string, content: string): void {
  fs.writeFileSync(
    path.join(fakeHome, '.config', 'tpk', 'slack.json'),
    content,
    'utf8',
  );
}

function failOnWarn(msg: string): void {
  assert.fail(`unexpected warning: ${msg}`);
}

describe('loadSlackConfig', () => {
  it('selects the plugin when slack.json is absent', () => {
    assert.deepStrictEqual(loadSlackConfig(makeFakeHome(), failOnWarn), {
      provider: 'plugin',
    });
  });

  it('selects the plugin when provider is omitted', () => {
    const fakeHome = makeFakeHome();
    writeSlackConfig(fakeHome, '{}');
    assert.deepStrictEqual(loadSlackConfig(fakeHome, failOnWarn), {
      provider: 'plugin',
    });
  });

  it('reads provider none', () => {
    const fakeHome = makeFakeHome();
    writeSlackConfig(fakeHome, '{"provider":"none"}');
    assert.deepStrictEqual(loadSlackConfig(fakeHome, failOnWarn), {
      provider: 'none',
    });
  });

  it('reads provider mcp with name and url', () => {
    const fakeHome = makeFakeHome();
    writeSlackConfig(
      fakeHome,
      JSON.stringify({
        provider: 'mcp',
        name: 'slack-enterprise',
        url: EXAMPLE_SLACK_URL,
      }),
    );
    assert.deepStrictEqual(loadSlackConfig(fakeHome, failOnWarn), {
      provider: 'mcp',
      name: 'slack-enterprise',
      url: EXAMPLE_SLACK_URL,
    });
  });

  it("defaults the mcp server name to 'slack'", () => {
    const fakeHome = makeFakeHome();
    writeSlackConfig(
      fakeHome,
      JSON.stringify({ provider: 'mcp', url: EXAMPLE_SLACK_URL }),
    );
    assert.deepStrictEqual(loadSlackConfig(fakeHome, failOnWarn), {
      provider: 'mcp',
      name: 'slack',
      url: EXAMPLE_SLACK_URL,
    });
  });

  const unusable: Array<[string, string]> = [
    ['invalid JSON', '{not json'],
    ['a JSON array', '[]'],
    ['an unknown provider', '{"provider":"teams"}'],
    ['mcp without a url', '{"provider":"mcp"}'],
    [
      'mcp with an http url',
      JSON.stringify({
        provider: 'mcp',
        url: 'http://slack-mcp.example.com/mcp',
      }),
    ],
    [
      'mcp with an invalid name',
      JSON.stringify({
        provider: 'mcp',
        name: 'slack.ent',
        url: EXAMPLE_SLACK_URL,
      }),
    ],
  ];
  for (const [label, content] of unusable) {
    it(`selects none with a warning for ${label}`, () => {
      const fakeHome = makeFakeHome();
      writeSlackConfig(fakeHome, content);
      const warnings: string[] = [];
      assert.deepStrictEqual(
        loadSlackConfig(fakeHome, (m) => warnings.push(m)),
        { provider: 'none' },
      );
      assert.equal(warnings.length, 1);
      assert.match(warnings[0]!, /slack\.json/);
      assert.doesNotMatch(
        warnings[0]!,
        /https?:\/\//,
        'warning must not echo the url',
      );
    });
  }
});

describe('registerSlackMcpServer', () => {
  const config = { name: 'slack-enterprise', url: EXAMPLE_SLACK_URL };

  it('adds the server over http at user scope', () => {
    const calls: SpawnCall[] = [];
    const ok = registerSlackMcpServer(config, makeFakeHome(), (cmd, args) =>
      calls.push({ cmd, args }),
    );

    assert.equal(ok, true);
    assert.deepStrictEqual(calls, [
      {
        cmd: 'claude',
        args: [
          'mcp',
          'add',
          '-s',
          'user',
          '-t',
          'http',
          '--',
          'slack-enterprise',
          EXAMPLE_SLACK_URL,
        ],
      },
    ]);
  });

  it('changes nothing when the same server is already registered', () => {
    const fakeHome = makeFakeHome();
    writeClaudeJson(fakeHome, {
      'slack-enterprise': { type: 'http', url: EXAMPLE_SLACK_URL },
    });
    const ok = registerSlackMcpServer(config, fakeHome, () =>
      assert.fail('must not spawn when the registration is current'),
    );
    assert.equal(ok, true);
  });

  it('replaces a registration with a different url', () => {
    const fakeHome = makeFakeHome();
    writeClaudeJson(fakeHome, {
      'slack-enterprise': {
        type: 'http',
        url: 'https://old-slack-mcp.example.com/mcp',
      },
    });
    const calls: SpawnCall[] = [];
    registerSlackMcpServer(config, fakeHome, (cmd, args) =>
      calls.push({ cmd, args }),
    );

    assert.equal(calls.length, 2);
    assert.deepStrictEqual(calls[0]?.args, [
      'mcp',
      'remove',
      '-s',
      'user',
      'slack-enterprise',
    ]);
    assert.deepStrictEqual(calls[1]?.args.slice(0, 2), ['mcp', 'add']);
  });

  it('returns false when claude mcp add fails', () => {
    assert.equal(
      registerSlackMcpServer(config, makeFakeHome(), alwaysThrowStub),
      false,
    );
  });
});

/** Runs installSlack and returns the first two args of each spawned command. */
function slackCommandsRun(fakeHome: string): string[][] {
  const calls: SpawnCall[] = [];
  installSlack(
    fakeHome,
    (cmd, args) => calls.push({ cmd, args }),
    () => {},
  );
  return calls.map((call) => call.args.slice(0, 2));
}

describe('installSlack', () => {
  it('installs only the plugin by default', () => {
    assert.deepStrictEqual(slackCommandsRun(makeFakeHome()), [
      ['plugin', 'install'],
    ]);
  });

  it('installs the plugin and registers the server for provider mcp', () => {
    const fakeHome = makeFakeHome();
    writeSlackConfig(
      fakeHome,
      JSON.stringify({
        provider: 'mcp',
        name: 'slack-enterprise',
        url: EXAMPLE_SLACK_URL,
      }),
    );
    assert.deepStrictEqual(slackCommandsRun(fakeHome), [
      ['plugin', 'install'],
      ['mcp', 'add'],
    ]);
  });

  it('does nothing for provider none', () => {
    const fakeHome = makeFakeHome();
    writeSlackConfig(fakeHome, '{"provider":"none"}');
    assert.deepStrictEqual(slackCommandsRun(fakeHome), []);
  });
});
