import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { c } from '../colors.js';
import {
  type SpawnFn,
  type WarnFn,
  defaultSpawn,
  defaultWarn,
  removeRegistrationsMatching,
  rewriteManagedAllowList,
} from './shared.js';

/**
 * Removes the legacy single-account 'github' MCP server registration (no suffix).
 * Runs unconditionally on every install run as an upgrade migration.
 * Uses explicit -s user scope flag for symmetry with mcp add calls (F-11).
 * Ignores failure (the registration may not exist on a fresh install).
 *
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 */
export function removeLegacyGithubRegistration(
  spawnFn: SpawnFn = defaultSpawn,
): void {
  try {
    spawnFn('claude', ['mcp', 'remove', '-s', 'user', 'github']);
    console.log(c.green("Removed legacy 'github' MCP registration"));
  } catch {
    // Registration was not present — that is fine
  }
}

/** File name of the wrapper that GitHub MCP servers were registered with. */
const GITHUB_WRAPPER_NAME = 'mcp-github.sh';

/**
 * Removes the GitHub MCP servers that were registered through the mcp-github.sh
 * wrapper (one `github-<key>` server per account), their `mcp__github-<key>__*`
 * allow-list entries in the installed ~/.claude/settings.json, and the installed
 * wrapper itself. tpk registers no GitHub MCP server; `gh` covers GitHub access.
 *
 * Servers are matched by the wrapper they launch, not by name, so a `github-*`
 * server the user registered themselves is left alone. An allow-list entry is
 * removed only for a server whose removal succeeded. The user's
 * ~/.config/tpk/github-pats.json is never touched.
 *
 * Does nothing to ~/.claude/settings.json when no matching server is found.
 *
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function removeGithubWrapperServers(
  homedir: string = os.homedir(),
  spawnFn: SpawnFn = defaultSpawn,
  warnFn: WarnFn = defaultWarn,
): void {
  const removed = removeRegistrationsMatching(
    'GitHub',
    (_name, config) =>
      typeof config === 'object' &&
      config !== null &&
      'command' in config &&
      typeof config.command === 'string' &&
      path.basename(config.command) === GITHUB_WRAPPER_NAME,
    homedir,
    spawnFn,
    warnFn,
  );

  if (removed.length > 0) {
    const staleEntries = new Set(removed.map((name) => `mcp__${name}__*`));
    rewriteManagedAllowList(
      'GitHub',
      (tool) => staleEntries.has(tool),
      new Set(),
      homedir,
      warnFn,
    );
  }

  fs.rmSync(path.join(homedir, '.claude', 'wrappers', GITHUB_WRAPPER_NAME), {
    force: true,
  });
}
