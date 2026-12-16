import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { c } from '../colors.js';

/**
 * Reads the cross-platform file mode of a path as an octal string.
 * Returns the mode string (e.g. "600", "755") or null if stat failed.
 * Tries BSD `stat -f` first and falls back to GNU `stat -c`, like the wrappers.
 */
export function readFileModeOctal(filePath: string): string | null {
  try {
    return execFileSync('stat', ['-f', '%Lp', filePath], {
      encoding: 'utf8',
    }).trim();
  } catch {
    try {
      return execFileSync('stat', ['-c', '%a', filePath], {
        encoding: 'utf8',
      }).trim();
    } catch {
      return null;
    }
  }
}

/**
 * A spawn function type used by the registration helpers so that tests
 * can inject a stub without needing to monkey-patch node:child_process.
 * The function receives the command and args; return value is ignored.
 * It MUST throw to indicate command failure.
 */
export type SpawnFn = (cmd: string, args: string[]) => void;

/**
 * Default spawnFn that calls execFileSync with stdio: "pipe".
 */
export function defaultSpawn(cmd: string, args: string[]): void {
  execFileSync(cmd, args, { stdio: 'pipe' });
}

/**
 * A warn function type used by the registration helpers so that tests can capture
 * warnings instead of printing them to stdout.
 */
export type WarnFn = (msg: string) => void;

export function defaultWarn(msg: string): void {
  console.log(c.yellow(msg));
}

/**
 * Asserts that ~/.claude/wrappers/ is not group- or world-writable (V-5).
 * Prints a warning if the directory mode has the group-write or world-write bit set.
 * This is a warning, not a failure — the user controls their own umask intent.
 *
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function assertWrappersDirNotWorldWritable(
  homedir: string = os.homedir(),
  warnFn: WarnFn = defaultWarn,
): void {
  const wrappersDir = path.join(homedir, '.claude', 'wrappers');
  const modeStr = readFileModeOctal(wrappersDir);
  if (modeStr === null) {
    // Can't stat the dir — skip silently (may not exist yet on a fresh install)
    return;
  }
  const modeNum = parseInt(modeStr, 8);
  if (isNaN(modeNum)) {
    return;
  }
  // Check group-write (020) or world-write (002) bits
  if ((modeNum & 0o022) !== 0) {
    warnFn(
      `Warning: ~/.claude/wrappers/ mode is ${modeStr}; should not be group- or world-writable\n` +
        `(recommended 0755). A writable wrappers directory could allow another process to\n` +
        `replace a wrapper and exfiltrate the tokens it reads.\n` +
        `Run: chmod 755 ~/.claude/wrappers`,
    );
  }
}

/**
 * Removes stale `<prefix>-<key>` MCP registrations from ~/.claude.json where
 * <key> is not in desiredKeys. Used by the Grafana and ArgoCD per-instance
 * registrations.
 *
 * @param prefix - Server-name prefix, e.g. "grafana" matches "grafana-<key>".
 * @param label - Human-readable name used in warnings, e.g. "Grafana".
 */
export function removeStalePrefixedRegistrations(
  prefix: string,
  label: string,
  desiredKeys: Set<string>,
  homedir: string,
  spawnFn: SpawnFn,
  warnFn: WarnFn,
): void {
  // Match <prefix>-<suffix> — .+ intentionally matches underscores, dots,
  // hyphens (a superset of every per-instance key validator). `prefix` is a
  // fixed lowercase literal supplied by callers, so it needs no escaping.
  const PREFIX_RE = new RegExp(`^${prefix}-(.+)$`);

  removeRegistrationsMatching(
    label,
    (name) => {
      const match = PREFIX_RE.exec(name);
      return match !== null && !desiredKeys.has(match[1]!);
    },
    homedir,
    spawnFn,
    warnFn,
  );
}

/**
 * Returns the user-scope MCP servers registered in ~/.claude.json as an object
 * mapping server name to its raw config entry. Returns {} when the file or the
 * `mcpServers` key is absent, and undefined when the file is not valid JSON.
 *
 * Data source: ~/.claude.json direct read — NOT claude mcp list.
 * Reads ~/.claude.json at top-level key `mcpServers` (object: server name -> config).
 * Verified against claude --version 2.1.119 on 2026-04-23 by inspecting a live
 * ~/.claude.json with at least one user-scope MCP server registered.
 * If a future claude release moves user-scope MCP state to a different key, update
 * the path and re-record the verified version above. Do NOT add a sidecar fallback --
 * the direct-read path is the only supported mechanism.
 */
export function readUserMcpServers(
  homedir: string,
): Record<string, unknown> | undefined {
  const claudeStorePath = path.join(homedir, '.claude.json');

  let raw: string;
  try {
    raw = fs.readFileSync(claudeStorePath, 'utf8');
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      // No Claude CLI state present
      return {};
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('mcpServers' in parsed)
  ) {
    return {};
  }

  const mcpServers = (parsed as Record<string, unknown>)['mcpServers'];
  if (typeof mcpServers !== 'object' || mcpServers === null) {
    return {};
  }
  return mcpServers as Record<string, unknown>;
}

/**
 * Warns about local-scope MCP servers in ~/.claude.json that share a name with
 * one of `names`. Claude Code matches servers across scopes by name and uses
 * the local entry over the user-scope one, so in those projects the installed
 * server, and any hardening its wrapper applies, is replaced. Project-scope
 * servers in a repository's `.mcp.json` take precedence too, but are not
 * visible from here.
 *
 * Reads `projects.<path>.mcpServers`, where Claude Code stores local-scope
 * servers. A missing or malformed file is skipped silently: the install does
 * not depend on this check.
 *
 * @returns The `<project path>: <server name>` pairs that were reported.
 */
export function warnShadowedUserServers(
  names: string[],
  homedir: string = os.homedir(),
  warnFn: WarnFn = defaultWarn,
): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      fs.readFileSync(path.join(homedir, '.claude.json'), 'utf8'),
    );
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null) return [];
  const projects = (parsed as Record<string, unknown>)['projects'];
  if (typeof projects !== 'object' || projects === null) return [];

  const wanted = new Set(names);
  const found: string[] = [];
  for (const [projectPath, project] of Object.entries(projects)) {
    if (typeof project !== 'object' || project === null) continue;
    const servers = (project as Record<string, unknown>)['mcpServers'];
    if (typeof servers !== 'object' || servers === null) continue;
    for (const name of Object.keys(servers)) {
      if (wanted.has(name)) found.push(`${projectPath}: ${name}`);
    }
  }

  if (found.length > 0) {
    warnFn(
      `Warning: these local-scope MCP servers replace the installed user-scope server of the same name in their project:\n` +
        found.map((f) => `  ${f}`).join('\n') +
        `\nRemove one with: claude mcp remove -s local <name> (run from that project).`,
    );
  }
  return found;
}

/**
 * Removes every user-scope MCP server from ~/.claude.json for which `matches`
 * returns true, using `claude mcp remove`, and returns the names of the servers
 * that were removed. A failed removal is skipped, not retried, and does not
 * abort the rest.
 *
 * @param label - Human-readable name used in warnings, e.g. "GitHub".
 * @param matches - Receives a server name and its raw config entry.
 */
export function removeRegistrationsMatching(
  label: string,
  matches: (name: string, config: unknown) => boolean,
  homedir: string,
  spawnFn: SpawnFn,
  warnFn: WarnFn,
): string[] {
  const mcpServers = readUserMcpServers(homedir);
  if (mcpServers === undefined) {
    warnFn(
      `Warning: ~/.claude.json contains invalid JSON -- skipping stale ${label} MCP cleanup`,
    );
    return [];
  }

  const removed: string[] = [];
  for (const [serverName, config] of Object.entries(mcpServers)) {
    if (!matches(serverName, config)) continue;

    try {
      spawnFn('claude', ['mcp', 'remove', '-s', 'user', serverName]);
      console.log(c.green(`Removed stale MCP registration '${serverName}'`));
      removed.push(serverName);
    } catch {
      // Best-effort — do not abort
    }
  }
  return removed;
}

/**
 * Rewrites the installed ~/.claude/settings.json `allowedTools` so that the
 * entries the caller manages (those for which `isManaged` returns true) are
 * exactly `desiredPatterns`: managed entries not in the desired set are
 * dropped, desired entries already present keep their position, and missing
 * ones are appended in sorted order. Unmanaged entries are untouched.
 *
 * Constitution check (Principle 2 — Install-time Self-Containment): the file
 * mutated is the installed ~/.claude/settings.json at the destination, NOT the
 * source claude/settings.json. Mutations happen at install time only; the
 * resulting file is fully self-contained and has no back-references to the repo.
 *
 * Atomic via temp + rename. Two concurrent install.sh runs are last-writer-wins
 * on the rename — the file will not corrupt, but one set of edits may be lost.
 * This is acceptable because parallel installs of this repo are not a supported
 * workflow.
 *
 * @param label - Human-readable name used in warnings, e.g. "GitHub".
 */
export function rewriteManagedAllowList(
  label: string,
  isManaged: (tool: string) => boolean,
  desiredPatterns: Set<string>,
  homedir: string,
  warnFn: WarnFn,
): void {
  const settingsPath = path.join(homedir, '.claude', 'settings.json');

  let raw: string;
  try {
    raw = fs.readFileSync(settingsPath, 'utf8');
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      warnFn(
        `Warning: ~/.claude/settings.json not found -- skipping ${label} allow-list update`,
      );
      return;
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    throw new Error(
      `settings.json: invalid JSON in ${settingsPath}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`settings.json: expected a JSON object in ${settingsPath}`);
  }

  const settings = parsed as Record<string, unknown>;
  const existingTools: string[] = Array.isArray(settings['allowedTools'])
    ? (settings['allowedTools'] as string[])
    : [];

  // Partition: keep unmanaged entries and desired managed entries; drop stale managed entries
  const kept: string[] = [];
  for (const tool of existingTools) {
    if (isManaged(tool)) {
      if (desiredPatterns.has(tool)) {
        kept.push(tool);
      }
      // else: stale — drop it
    } else {
      kept.push(tool);
    }
  }

  // Append any desired patterns not already present, in sorted order
  const alreadyPresent = new Set(kept.filter((t) => isManaged(t)));
  const toAdd = [...desiredPatterns]
    .filter((p) => !alreadyPresent.has(p))
    .toSorted();
  const updatedTools = [...kept, ...toAdd];

  settings['allowedTools'] = updatedTools;

  // Atomic write via temp + rename
  const tmpPath = `${settingsPath}.tmp.${process.pid}.${randomBytes(8).toString('hex')}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(settings, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, settingsPath);
  } catch (err: unknown) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup errors
    }
    throw err;
  }
}
