import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';
import { installClaudeWhitelist } from './claude.js';
import {
  CLAUDE_WHITELIST_DIRS,
  CLAUDE_WHITELIST_FILES,
  LITE_EXCLUDED_PATHS,
} from './constants.js';

const repoClaudeDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'claude',
);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-tpk-test-'));

// Build a fake source tree: tmpDir/claude/ with all whitelisted items
function buildFakeClaudeSrc(
  base: string,
  include: string[] = [...CLAUDE_WHITELIST_FILES, ...CLAUDE_WHITELIST_DIRS],
) {
  const claudeSrc = path.join(base, 'claude');
  fs.mkdirSync(claudeSrc, { recursive: true });
  for (const name of include) {
    const p = path.join(claudeSrc, name);
    if (name === 'settings.json') {
      fs.writeFileSync(p, JSON.stringify({ fake: 'settings.json' }));
    } else if (CLAUDE_WHITELIST_FILES.includes(name)) {
      fs.writeFileSync(p, `fake ${name}`);
    } else {
      fs.mkdirSync(p, { recursive: true });
    }
  }
  return base;
}

after(() => {
  fs.rmSync(tmpDir, { recursive: true });
});

describe('installClaudeWhitelist', () => {
  it('installs all whitelisted items into destRoot/.claude', () => {
    const src = path.join(tmpDir, 'full-install-src');
    const dest = path.join(tmpDir, 'full-install-dest');
    buildFakeClaudeSrc(src);
    installClaudeWhitelist(src, dest);
    const dotClaude = path.join(dest, '.claude');
    for (const name of CLAUDE_WHITELIST_FILES) {
      assert.ok(
        fs.existsSync(path.join(dotClaude, name)),
        `${name} should be installed`,
      );
    }
    for (const name of CLAUDE_WHITELIST_DIRS) {
      assert.ok(
        fs.existsSync(path.join(dotClaude, name)),
        `${name}/ should be installed`,
      );
    }
  });

  it('preserves the executable bit on installed scripts', () => {
    const src = path.join(tmpDir, 'exec-bit-src');
    const dest = path.join(tmpDir, 'exec-bit-dest');
    const claudeSrc = path.join(src, 'claude');
    const scriptsDir = path.join(claudeSrc, 'scripts');
    fs.mkdirSync(scriptsDir, { recursive: true });
    const scriptFile = path.join(scriptsDir, 'sample.sh');
    fs.writeFileSync(scriptFile, '#!/bin/sh\necho hello\n');
    fs.chmodSync(scriptFile, 0o755);
    installClaudeWhitelist(src, dest);
    const destPath = path.join(dest, '.claude', 'scripts', 'sample.sh');
    assert.ok(
      (fs.statSync(destPath).mode & 0o100) !== 0,
      'installed script should have owner-execute bit set',
    );
  });

  it('skips missing items without throwing', () => {
    const src = path.join(tmpDir, 'partial-install-src');
    const dest = path.join(tmpDir, 'partial-install-dest');
    // Only include a subset
    buildFakeClaudeSrc(src, ['settings.json', 'skills']);
    assert.doesNotThrow(() => installClaudeWhitelist(src, dest));
    const dotClaude = path.join(dest, '.claude');
    assert.ok(fs.existsSync(path.join(dotClaude, 'settings.json')));
    assert.ok(fs.existsSync(path.join(dotClaude, 'skills')));
    assert.ok(!fs.existsSync(path.join(dotClaude, 'CLAUDE.md')));
  });

  it('merges settings.json, preserving local-only keys and applying template conflicts', () => {
    const src = path.join(tmpDir, 'merge-settings-src');
    const dest = path.join(tmpDir, 'merge-settings-dest');
    buildFakeClaudeSrc(src, ['settings.json']);
    fs.writeFileSync(
      path.join(src, 'claude', 'settings.json'),
      JSON.stringify({
        allowedTools: ['Bash', 'Read'],
        env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'template-model' },
      }),
    );
    const destSettingsPath = path.join(dest, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(destSettingsPath), { recursive: true });
    fs.writeFileSync(
      destSettingsPath,
      JSON.stringify({
        apiKeyHelper: 'helper.sh',
        model: 'claude-opus-4-8[1m]',
        env: {
          ANTHROPIC_BASE_URL: 'https://local.example.com',
          ANTHROPIC_DEFAULT_OPUS_MODEL: 'local-model',
        },
      }),
    );
    installClaudeWhitelist(src, dest);
    const merged = JSON.parse(fs.readFileSync(destSettingsPath, 'utf8'));
    assert.strictEqual(merged.apiKeyHelper, 'helper.sh');
    assert.strictEqual(merged.model, 'claude-opus-4-8[1m]');
    assert.strictEqual(
      merged.env.ANTHROPIC_BASE_URL,
      'https://local.example.com',
    );
    assert.strictEqual(
      merged.env.ANTHROPIC_DEFAULT_OPUS_MODEL,
      'template-model',
    );
    assert.deepStrictEqual(merged.allowedTools, ['Bash', 'Read']);
  });
});

function buildTree(base: string): void {
  const files = [
    'agents/dungeonmaster.md',
    'agents/ruinor.md',
    'commands/feature.md',
    'commands/wayblade-keeper.md',
    'references/dm-routing-examples.md',
    'references/templates/intake-gate-templates.md',
    'references/review-gates.md',
    'skills/planning/SKILL.md',
  ];
  for (const rel of files) {
    const p = path.join(base, 'claude', rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, rel);
  }
}

describe('installClaudeWhitelist lite profile', () => {
  it('leaves out the pipeline agents, DM commands, and DM-only references', () => {
    const src = path.join(tmpDir, 'lite-src');
    const dest = path.join(tmpDir, 'lite-dest');
    buildTree(src);
    installClaudeWhitelist(src, dest, 'lite');
    const dotClaude = path.join(dest, '.claude');
    for (const rel of [
      'agents/dungeonmaster.md',
      'commands/feature.md',
      'references/dm-routing-examples.md',
      'references/templates',
    ]) {
      assert.ok(!fs.existsSync(path.join(dotClaude, rel)), `${rel} is skipped`);
    }
    for (const rel of [
      'agents/ruinor.md',
      'commands/wayblade-keeper.md',
      'references/review-gates.md',
      'skills/planning/SKILL.md',
    ]) {
      assert.ok(fs.existsSync(path.join(dotClaude, rel)), `${rel} is kept`);
    }
  });

  it('installs everything under the default full profile', () => {
    const src = path.join(tmpDir, 'full-profile-src');
    const dest = path.join(tmpDir, 'full-profile-dest');
    buildTree(src);
    installClaudeWhitelist(src, dest);
    const dotClaude = path.join(dest, '.claude');
    assert.ok(fs.existsSync(path.join(dotClaude, 'agents/dungeonmaster.md')));
    assert.ok(
      fs.existsSync(
        path.join(dotClaude, 'references/templates/intake-gate-templates.md'),
      ),
    );
  });

  it('drops the skipped files when a full install is switched to lite', () => {
    const src = path.join(tmpDir, 'switch-src');
    const dest = path.join(tmpDir, 'switch-dest');
    buildTree(src);
    installClaudeWhitelist(src, dest);
    installClaudeWhitelist(src, dest, 'lite');
    const dotClaude = path.join(dest, '.claude');
    assert.ok(!fs.existsSync(path.join(dotClaude, 'agents/dungeonmaster.md')));
    assert.ok(fs.existsSync(path.join(dotClaude, 'agents/ruinor.md')));
  });
});

const isLiteExcluded = (rel: string) =>
  LITE_EXCLUDED_PATHS.some((p) => rel === p || rel.startsWith(`${p}/`));

describe('LITE_EXCLUDED_PATHS against the real claude/ tree', () => {
  it('lists only paths that exist', () => {
    for (const rel of LITE_EXCLUDED_PATHS) {
      assert.ok(
        fs.existsSync(path.join(repoClaudeDir, rel)),
        `${rel} is excluded from the lite profile but does not exist`,
      );
    }
  });

  it('is not referenced by anything the lite profile installs', () => {
    const kept: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = path
          .relative(repoClaudeDir, full)
          .split(path.sep)
          .join('/');
        if (entry.isDirectory()) walk(full);
        else if (!isLiteExcluded(rel) && !/^test-.*\.sh$/.test(entry.name)) {
          kept.push(rel);
        }
      }
    };
    walk(repoClaudeDir);

    // Pointers to references are written as paths (references/<name>); a bare
    // file name in prose is not a pointer, and a repo path (claude/references/...)
    // is a maintainer note, not something an installed file follows.
    const referencePaths = LITE_EXCLUDED_PATHS.filter((p) =>
      p.startsWith('references/'),
    ).map((p) => (p.endsWith('.md') ? p : `${p}/`));
    const problems: string[] = [];
    for (const rel of kept) {
      const text = fs.readFileSync(path.join(repoClaudeDir, rel), 'utf8');
      for (const target of referencePaths) {
        const pointer = new RegExp(`(?<!claude/)${target.replace('.', '\\.')}`);
        if (pointer.test(text)) problems.push(`${rel} points at ${target}`);
      }
    }
    assert.deepEqual(problems, []);
  });
});

function readSettings(dest: string): Record<string, any> {
  return JSON.parse(
    fs.readFileSync(path.join(dest, '.claude', 'settings.json'), 'utf8'),
  );
}

describe('installClaudeWhitelist local model', () => {
  const localModel = {
    endpoint: 'http://localhost:11434',
    model: 'local-model:latest',
  };

  it('writes the endpoint settings into a fresh settings.json', () => {
    const src = path.join(tmpDir, 'local-fresh-src');
    const dest = path.join(tmpDir, 'local-fresh-dest');
    buildFakeClaudeSrc(src, ['settings.json']);
    installClaudeWhitelist(src, dest, 'full', localModel);
    const settings = readSettings(dest);
    assert.equal(settings.fake, 'settings.json');
    assert.equal(settings.env.ANTHROPIC_BASE_URL, localModel.endpoint);
    assert.equal(settings.env.ANTHROPIC_DEFAULT_SONNET_MODEL, localModel.model);
  });

  it('wins over the template and the live file, and keeps other live keys', () => {
    const src = path.join(tmpDir, 'local-merge-src');
    const dest = path.join(tmpDir, 'local-merge-dest');
    buildFakeClaudeSrc(src, ['settings.json']);
    fs.writeFileSync(
      path.join(src, 'claude', 'settings.json'),
      JSON.stringify({
        env: { KEEP: 'template', ANTHROPIC_DEFAULT_OPUS_MODEL: 'template' },
      }),
    );
    const destSettings = path.join(dest, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(destSettings), { recursive: true });
    fs.writeFileSync(
      destSettings,
      JSON.stringify({
        apiKeyHelper: 'helper.sh',
        env: { ANTHROPIC_BASE_URL: 'https://old.example.com' },
      }),
    );
    installClaudeWhitelist(src, dest, 'full', localModel);
    const settings = readSettings(dest);
    assert.equal(settings.apiKeyHelper, 'helper.sh');
    assert.equal(settings.env.KEEP, 'template');
    assert.equal(settings.env.ANTHROPIC_BASE_URL, localModel.endpoint);
    assert.equal(settings.env.ANTHROPIC_DEFAULT_OPUS_MODEL, localModel.model);
  });

  it('adds nothing without the option', () => {
    const src = path.join(tmpDir, 'local-none-src');
    const dest = path.join(tmpDir, 'local-none-dest');
    buildFakeClaudeSrc(src, ['settings.json']);
    installClaudeWhitelist(src, dest);
    assert.equal(readSettings(dest).env, undefined);
  });

  it('leaves the endpoint settings in place on a later install without the option', () => {
    const src = path.join(tmpDir, 'local-sticky-src');
    const dest = path.join(tmpDir, 'local-sticky-dest');
    buildFakeClaudeSrc(src, ['settings.json']);
    installClaudeWhitelist(src, dest, 'full', localModel);
    installClaudeWhitelist(src, dest);
    assert.equal(
      readSettings(dest).env.ANTHROPIC_BASE_URL,
      localModel.endpoint,
    );
  });
});
