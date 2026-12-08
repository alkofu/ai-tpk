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

/**
 * Paths under ~/.claude that claude/ does not ship. Copying never deletes files, so each install run removes these
 * to keep retired artifacts from lingering after the repository drops them.
 */
export const CLAUDE_REMOVED_PATHS: readonly string[] = [
  'commands/review-pr.md',
];

/** Minimum Node.js version required by install.sh (major.minor) */
export const NODE_MIN_VERSION = '18.18.0';
