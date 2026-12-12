import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  removeGithubWrapperServers,
  removeLegacyGithubRegistration,
} from './github.js';
import {
  type SpawnCall,
  alwaysThrowStub,
  makeFakeHome,
  noOpStub,
  readSettings,
  writeClaudeJson,
  writeSettings,
} from './test-helpers.js';

// ---------------------------------------------------------------------------
// removeLegacyGithubRegistration
// ---------------------------------------------------------------------------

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
// removeGithubWrapperServers
// ---------------------------------------------------------------------------

function githubWrapperPath(fakeHome: string): string {
  return path.join(fakeHome, '.claude', 'wrappers', 'mcp-github.sh');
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
