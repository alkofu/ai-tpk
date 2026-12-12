import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  installSlackPlugin,
  loadSlackConfig,
  registerSlackMcpServer,
  installSlack,
} from './slack.js';
import {
  type SpawnCall,
  alwaysThrowStub,
  makeFakeHome,
  writeClaudeJson,
} from './test-helpers.js';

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
