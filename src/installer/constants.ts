/** Sub-directories of claude/ installed into ~/.claude */
export const CLAUDE_WHITELIST_DIRS: readonly string[] = [
  'skills',
  'agents',
  'hooks',
  'commands',
  'references',
  'scripts',
];

/** Standalone files of claude/ installed into ~/.claude */
export const CLAUDE_WHITELIST_FILES: readonly string[] = [
  'settings.json',
  'CLAUDE.md',
];

/** Minimum Node.js version required by install.sh (major.minor) */
export const NODE_MIN_VERSION = '18.18.0';

/** Install profiles accepted by `--profile`. `full` installs everything. */
export const INSTALL_PROFILES = ['full', 'lite'] as const;
export type InstallProfile = (typeof INSTALL_PROFILES)[number];

/**
 * Paths under claude/ that the `lite` profile leaves out: the Dungeon Master
 * pipeline agents, the commands that only route into them, and the references
 * only they load. Paths are relative to claude/ and use forward slashes; a
 * directory entry excludes everything beneath it.
 */
export const LITE_EXCLUDED_PATHS: readonly string[] = [
  'agents/dungeonmaster.md',
  'agents/askmaw.md',
  'agents/pathfinder.md',
  'agents/bitsmith.md',
  'agents/quill.md',
  'agents/talekeeper.md',
  'agents/everwise.md',
  'commands/ask.md',
  'commands/brief.md',
  'commands/bug.md',
  'commands/bug-issue.md',
  'commands/do.md',
  'commands/feature.md',
  'commands/feature-issue.md',
  'commands/ops.md',
  'commands/resume-session.md',
  'references/agent-model-policy.md',
  'references/constitution-injection-mechanics.md',
  'references/dm-advisory-workflow.md',
  'references/dm-bitsmith-escalation.md',
  'references/dm-completion-phase.md',
  'references/dm-explore-options-gate.md',
  'references/dm-investigative-gate.md',
  'references/dm-routing-examples.md',
  'references/dm-session-intents.md',
  'references/dm-trivial-and-self-review.md',
  'references/draft-issue-protocol.md',
  'references/templates',
];
