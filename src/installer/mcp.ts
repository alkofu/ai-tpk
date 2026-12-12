import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { parse as parseYaml } from 'yaml';
import { c } from './colors.js';

interface McpServerConfig {
  name: string;
  scope: 'user' | 'project';
  transport: 'stdio' | 'sse' | 'streamable-http';
  prereq?: string;
  env?: Record<string, string>;
  command?: string;
  args?: string[];
  wrapper?: string;
}

interface McpServersFile {
  servers: McpServerConfig[];
}

/**
 * Expands $HOME and ${HOME} and $USER and ${USER} in a string value using
 * os.homedir() and os.userInfo().username respectively. No eval or shell
 * is used.
 */
export function expandVars(value: string): string {
  const home = os.homedir();
  const user = os.userInfo().username;
  return value
    .replace(/\$\{HOME\}|\$HOME(?!\w)/g, home)
    .replace(/\$\{USER\}|\$USER(?!\w)/g, user);
}

/**
 * Reads and validates mcp-servers.json from the given repo root directory.
 * - Returns [] if the file does not exist (graceful degradation).
 * - Throws on malformed JSON or schema violations.
 */
export function loadMcpServers(repoRoot: string): McpServerConfig[] {
  const filePath = path.join(repoRoot, 'src/mcp/mcp-servers.json');

  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      console.log(
        c.yellow(
          'Warning: mcp-servers.json not found -- skipping MCP server setup',
        ),
      );
      return [];
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`mcp-servers.json: invalid JSON in ${filePath}`);
  }

  if (typeof parsed !== 'object' || parsed === null || !('servers' in parsed)) {
    throw new Error("mcp-servers.json: missing top-level 'servers' field");
  }

  const { servers } = parsed as McpServersFile;

  if (!Array.isArray(servers)) {
    throw new Error("mcp-servers.json: 'servers' must be an array");
  }

  const validScopes = ['user', 'project'] as const;
  const validTransports = ['stdio', 'sse', 'streamable-http'] as const;

  for (const entry of servers as unknown[]) {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error('mcp-servers.json: each server entry must be an object');
    }
    const server = entry as Record<string, unknown>;

    if (typeof server['name'] !== 'string' || server['name'].trim() === '') {
      throw new Error(
        "mcp-servers.json: server entry missing required non-empty 'name' field",
      );
    }
    const name = server['name'] as string;

    if (
      !validScopes.includes(server['scope'] as (typeof validScopes)[number])
    ) {
      throw new Error(
        `mcp-servers.json: server '${name}' has invalid scope '${String(server['scope'])}' -- must be 'user' or 'project'`,
      );
    }

    if (
      !validTransports.includes(
        server['transport'] as (typeof validTransports)[number],
      )
    ) {
      throw new Error(
        `mcp-servers.json: server '${name}' has invalid transport '${String(server['transport'])}' -- must be 'stdio', 'sse', or 'streamable-http'`,
      );
    }

    const hasWrapper =
      typeof server['wrapper'] === 'string' &&
      (server['wrapper'] as string).trim() !== '';
    const hasCommand =
      typeof server['command'] === 'string' &&
      (server['command'] as string).trim() !== '';

    if (hasWrapper && hasCommand) {
      throw new Error(
        `mcp-servers.json: server '${name}' must not have both 'wrapper' and 'command' fields`,
      );
    }

    if (!hasWrapper && !hasCommand) {
      throw new Error(
        `mcp-servers.json: server '${name}' must have either 'wrapper' or 'command' field`,
      );
    }
  }

  return servers as McpServerConfig[];
}

/**
 * Constructs the argument array for `claude mcp add` from a structured server
 * config. Variable expansion is applied to env values and args entries.
 *
 * For wrapper-based servers, the wrapper script path is resolved to an absolute
 * path and validated to exist on disk. No `-e` flags are emitted.
 */
export function buildAddArgs(
  server: McpServerConfig,
  repoRoot: string,
  homedir: string = os.homedir(),
): string[] {
  if (server.wrapper !== undefined) {
    const absoluteWrapperPath =
      server.scope === 'user'
        ? path.join(homedir, '.claude', server.wrapper)
        : path.join(repoRoot, server.wrapper);
    try {
      fs.statSync(absoluteWrapperPath);
    } catch (err: unknown) {
      if (
        err instanceof Error &&
        (err as NodeJS.ErrnoException).code === 'ENOENT'
      ) {
        throw new Error(
          `Wrapper script not found: ${absoluteWrapperPath} (defined in server '${server.name}')`,
          { cause: err },
        );
      }
      throw err;
    }
    return [
      '-s',
      server.scope,
      '-t',
      server.transport,
      '--',
      server.name,
      absoluteWrapperPath,
    ];
  }

  const result: string[] = ['-s', server.scope, '-t', server.transport];

  for (const [key, value] of Object.entries(server.env ?? {})) {
    result.push('-e', `${key}=${expandVars(value)}`);
  }

  if (!server.command) {
    // Should not be reachable: loadMcpServers ensures exactly one of wrapper/command is set.
    throw new Error(`Server '${server.name}' has no command or wrapper field`);
  }

  result.push('--', server.name, server.command);

  for (const arg of server.args ?? []) {
    result.push(expandVars(arg));
  }

  return result;
}

// Path where install stamps are persisted across runs.
const STAMPS_PATH = path.join(
  os.homedir(),
  '.claude',
  '.mcp-install-stamps.json',
);

/**
 * Computes a stable signature string for a wrapper-based server config.
 * The signature captures the fields that affect the `claude mcp add` invocation:
 * name, scope, transport, and the resolved absolute wrapper path.
 *
 * Throws if `server.wrapper` is undefined (not a wrapper-based server).
 */
export function computeConfigSignature(
  server: McpServerConfig,
  repoRoot: string,
  homedir: string = os.homedir(),
): string {
  if (server.wrapper === undefined) {
    throw new Error(
      `computeConfigSignature: server '${server.name}' has no wrapper field`,
    );
  }
  const wrapperPath =
    server.scope === 'user'
      ? path.join(homedir, '.claude', server.wrapper)
      : path.join(repoRoot, server.wrapper);
  return JSON.stringify({
    name: server.name,
    scope: server.scope,
    transport: server.transport,
    wrapperPath,
  });
}

/**
 * Reads the MCP install stamps file from disk.
 * Returns {} on ENOENT (file not yet created) or invalid JSON (corrupted).
 * Re-throws all other errors.
 */
export function readStamps(stampsPath: string): Record<string, string> {
  let raw: string;
  try {
    raw = fs.readFileSync(stampsPath, 'utf8');
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      return {};
    }
    throw err;
  }
  try {
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    console.log(
      c.yellow(
        `Warning: MCP stamps file at ${stampsPath} contains invalid JSON -- resetting`,
      ),
    );
    return {};
  }
}

/**
 * Writes the MCP install stamps to disk as pretty-printed JSON.
 * On any write failure, logs a yellow warning and returns without throwing.
 */
export function writeStamps(
  stampsPath: string,
  stamps: Record<string, string>,
): void {
  try {
    fs.writeFileSync(stampsPath, JSON.stringify(stamps, null, 2), 'utf8');
  } catch {
    console.log(
      c.yellow(
        `Warning: failed to write MCP stamps file at ${stampsPath} -- stamp-based skipping will not persist`,
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Shared registration helpers and GitHub MCP cleanup
// ---------------------------------------------------------------------------

/**
 * Reads the cross-platform file mode of a path as an octal string.
 * Returns the mode string (e.g. "600", "755") or null if stat failed.
 * Tries BSD `stat -f` first and falls back to GNU `stat -c`, like the wrappers.
 */
function readFileModeOctal(filePath: string): string | null {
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
type SpawnFn = (cmd: string, args: string[]) => void;

/**
 * Default spawnFn that calls execFileSync with stdio: "pipe".
 */
function defaultSpawn(cmd: string, args: string[]): void {
  execFileSync(cmd, args, { stdio: 'pipe' });
}

/**
 * A warn function type used by the registration helpers so that tests can capture
 * warnings instead of printing them to stdout.
 */
type WarnFn = (msg: string) => void;

function defaultWarn(msg: string): void {
  console.log(c.yellow(msg));
}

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

/**
 * Removes stale `<prefix>-<key>` MCP registrations from ~/.claude.json where
 * <key> is not in desiredKeys. Used by the Grafana and ArgoCD per-instance
 * registrations.
 *
 * @param prefix - Server-name prefix, e.g. "grafana" matches "grafana-<key>".
 * @param label - Human-readable name used in warnings, e.g. "Grafana".
 */
function removeStalePrefixedRegistrations(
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
function readUserMcpServers(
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
 * Removes every user-scope MCP server from ~/.claude.json for which `matches`
 * returns true, using `claude mcp remove`, and returns the names of the servers
 * that were removed. A failed removal is skipped, not retried, and does not
 * abort the rest.
 *
 * @param label - Human-readable name used in warnings, e.g. "GitHub".
 * @param matches - Receives a server name and its raw config entry.
 */
function removeRegistrationsMatching(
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
function rewriteManagedAllowList(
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

// ---------------------------------------------------------------------------
// Grafana per-cluster support
// ---------------------------------------------------------------------------

/**
 * Cluster ids become part of the server name `grafana-<id>` and of tool names
 * `mcp__grafana-<id>__<tool>`. Claude Code rewrites `.` (and other special
 * characters) to `_` in tool names, and treats `__` as a separator, so ids are
 * restricted to letters, digits, and hyphens to keep the allow-list and agent
 * `tools:` entries an exact match for the real tool names. mcp-grafana.sh
 * applies the same check.
 */
const GRAFANA_CLUSTER_ID_RE = /^[a-zA-Z0-9-]+$/;

/** Placeholder in agent `tools:` lines, expanded per cluster at install time. */
export const GRAFANA_AGENT_TOOLS_PLACEHOLDER = 'mcp__grafana__*';

/**
 * Removes the legacy single-cluster 'grafana' MCP server registration, which
 * was configured per session by tpk. Runs unconditionally on every install as
 * an upgrade migration; ignores failure (absent on fresh installs).
 *
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 */
export function removeLegacyGrafanaRegistration(
  spawnFn: SpawnFn = defaultSpawn,
): void {
  try {
    spawnFn('claude', ['mcp', 'remove', '-s', 'user', 'grafana']);
    console.log(c.green("Removed legacy 'grafana' MCP registration"));
  } catch {
    // Registration was not present — that is fine
  }
}

/**
 * Reads ~/.config/tpk/grafana-clusters.yaml and returns the sorted ids of the
 * clusters that get a read-only MCP server: those with a valid id, a non-empty
 * `url`, and a non-empty `viewer_token`. Clusters failing any check are skipped
 * with a warning that names the cluster, never a token. Returns [] (with a
 * warning) when the file is absent.
 *
 * Throws on malformed YAML or a file whose top level is not
 * `{ clusters: [...] }`, so a malformed credentials file fails the install
 * loudly. Error messages never include file contents.
 *
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function loadGrafanaViewerClusters(
  homedir: string = os.homedir(),
  warnFn: WarnFn = defaultWarn,
): string[] {
  const clustersPath = path.join(
    homedir,
    '.config',
    'tpk',
    'grafana-clusters.yaml',
  );

  let raw: string;
  try {
    raw = fs.readFileSync(clustersPath, 'utf8');
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      warnFn(
        'Warning: ~/.config/tpk/grafana-clusters.yaml not found -- skipping Grafana MCP setup',
      );
      return [];
    }
    throw err;
  }

  const modeStr = readFileModeOctal(clustersPath);
  if (modeStr !== null && (modeStr.replace(/^0+/, '') || '0') !== '600') {
    warnFn(
      `Warning: ~/.config/tpk/grafana-clusters.yaml mode is ${modeStr}; recommended mode is 0600.\n` +
        `Run: chmod 600 ~/.config/tpk/grafana-clusters.yaml\n` +
        `The wrapper will refuse to read this file at MCP server boot until the mode is fixed.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(raw);
  } catch (err: unknown) {
    // SECURITY: report the error type only — YAML errors can quote the
    // offending line, which may contain a token.
    const kind = err instanceof Error ? err.constructor.name : typeof err;
    throw new Error(
      `grafana-clusters.yaml: invalid YAML in ${clustersPath} (${kind})`,
      { cause: err },
    );
  }

  const clusters =
    typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)['clusters']
      : undefined;
  if (!Array.isArray(clusters)) {
    throw new Error(
      `grafana-clusters.yaml: ${clustersPath} must contain a top-level 'clusters' list`,
    );
  }

  const ids = new Set<string>();
  for (const [index, entry] of clusters.entries()) {
    const cluster =
      typeof entry === 'object' && entry !== null && !Array.isArray(entry)
        ? (entry as Record<string, unknown>)
        : {};
    const id = cluster['id'];
    if (typeof id !== 'string' || !GRAFANA_CLUSTER_ID_RE.test(id)) {
      // SECURITY: identify by position — the id itself may be malformed.
      warnFn(
        `Warning: grafana-clusters.yaml cluster #${index + 1} has a missing or invalid id ` +
          `(letters, digits, and hyphens only) -- skipping`,
      );
      continue;
    }
    if (ids.has(id)) {
      warnFn(
        `Warning: grafana-clusters.yaml has a duplicate cluster id '${id}' -- skipping the repeat`,
      );
      continue;
    }
    const url = cluster['url'];
    const token = cluster['viewer_token'];
    if (typeof url !== 'string' || url.trim() === '') {
      warnFn(
        `Warning: Grafana cluster '${id}' has no url -- skipping its MCP server`,
      );
      continue;
    }
    if (typeof token !== 'string' || token.trim() === '') {
      // SECURITY: identify the offending entry by id only, never by value.
      warnFn(
        `Warning: Grafana cluster '${id}' has no viewer_token -- skipping its MCP server`,
      );
      continue;
    }
    ids.add(id);
  }

  return [...ids].toSorted();
}

/**
 * Registers one read-only `grafana-<id>` MCP server per cluster id. Only
 * GRAFANA_CLUSTER is passed as env; the wrapper resolves the url and viewer
 * token from grafana-clusters.yaml at boot, so no token reaches
 * ~/.claude.json. Each registration is removed first so re-runs are
 * idempotent.
 *
 * @param clusterIds - Validated ids from loadGrafanaViewerClusters.
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 * @returns Set of successfully registered cluster ids.
 */
export function registerGrafanaClusters(
  clusterIds: string[],
  homedir: string = os.homedir(),
  spawnFn: SpawnFn = defaultSpawn,
): Set<string> {
  const wrapperPath = path.join(
    homedir,
    '.claude',
    'wrappers',
    'mcp-grafana.sh',
  );
  const registered = new Set<string>();

  for (const id of clusterIds) {
    try {
      spawnFn('claude', ['mcp', 'remove', '-s', 'user', `grafana-${id}`]);
    } catch {
      // Not previously registered — fine
    }

    try {
      spawnFn('claude', [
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
      ]);
      console.log(c.green(`MCP server 'grafana-${id}' added`));
      registered.add(id);
    } catch {
      console.log(c.red(`Failed to add MCP server 'grafana-${id}'`));
    }
  }

  return registered;
}

/**
 * Removes `grafana-<id>` registrations whose id is not in desiredIds.
 *
 * @param desiredIds - The set of cluster ids currently registered.
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function removeStaleGrafanaRegistrations(
  desiredIds: Set<string>,
  homedir: string = os.homedir(),
  spawnFn: SpawnFn = defaultSpawn,
  warnFn: WarnFn = defaultWarn,
): void {
  removeStalePrefixedRegistrations(
    'grafana',
    'Grafana',
    desiredIds,
    homedir,
    spawnFn,
    warnFn,
  );
}

/**
 * Sets the installed ~/.claude/settings.json allow-list to exactly one
 * `mcp__grafana-<id>__*` entry per registered cluster. Whole-server approval
 * is safe because every server runs with --disable-write on a viewer token.
 * Also drops the legacy per-tool `mcp__grafana__<tool>` entries left over from
 * the single-cluster server, which local allow-list unions would otherwise
 * keep forever.
 *
 * @param clusterIds - The set of successfully registered cluster ids.
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function updateGrafanaAllowList(
  clusterIds: Set<string>,
  homedir: string = os.homedir(),
  warnFn: WarnFn = defaultWarn,
): void {
  const GRAFANA_CLUSTER_PATTERN_RE = /^mcp__grafana-[a-zA-Z0-9-]+__\*$/;
  rewriteManagedAllowList(
    'Grafana',
    (tool) =>
      tool.startsWith('mcp__grafana__') ||
      GRAFANA_CLUSTER_PATTERN_RE.test(tool),
    new Set([...clusterIds].map((id) => `mcp__grafana-${id}__*`)),
    homedir,
    warnFn,
  );
}

/**
 * Returns `content` with the GRAFANA_AGENT_TOOLS_PLACEHOLDER entry on the
 * frontmatter `tools:` line replaced by one `mcp__grafana-<id>__*` entry per
 * cluster (in the given order), or removed when there are none. The line's
 * quoting style and the order of the other entries are preserved. Returns
 * `content` unchanged when it has no frontmatter, no `tools:` line, or no
 * placeholder.
 */
export function expandGrafanaAgentTools(
  content: string,
  clusterIds: string[],
): string {
  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(content);
  if (frontmatter === null) return content;

  const toolsLine = /^tools:[ \t]*(.*)$/m.exec(frontmatter[1]!);
  if (toolsLine === null) return content;

  const rawValue = toolsLine[1]!.trim();
  const quote = /^(["'])[\s\S]*\1$/.test(rawValue) ? rawValue[0]! : '';
  const inner = quote === '' ? rawValue : rawValue.slice(1, -1);
  const entries = inner
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e !== '');
  if (!entries.includes(GRAFANA_AGENT_TOOLS_PLACEHOLDER)) return content;

  const expanded = entries.flatMap((e) =>
    e === GRAFANA_AGENT_TOOLS_PLACEHOLDER
      ? clusterIds.map((id) => `mcp__grafana-${id}__*`)
      : [e],
  );
  const newLine = `tools: ${quote}${expanded.join(', ')}${quote}`;

  // Offsets: frontmatter body starts after the opening "---\n" (4 chars).
  const lineStart = 4 + toolsLine.index;
  const lineEnd = lineStart + toolsLine[0].length;
  return content.slice(0, lineStart) + newLine + content.slice(lineEnd);
}

/**
 * Applies expandGrafanaAgentTools to every installed agent in
 * ~/.claude/agents/, so agents that restrict their tools can reach the
 * per-cluster servers (Claude Code allows no wildcard in the server-name
 * segment, so `mcp__grafana-*__*` would match nothing). The agents directory
 * is re-copied from the repo on every install, so the placeholder is always
 * present to expand.
 *
 * @param clusterIds - The set of successfully registered cluster ids.
 * @param homedir - Injectable for testing; defaults to os.homedir().
 */
export function updateGrafanaAgentTools(
  clusterIds: Set<string>,
  homedir: string = os.homedir(),
): void {
  const agentsDir = path.join(homedir, '.claude', 'agents');
  let names: string[];
  try {
    names = fs.readdirSync(agentsDir);
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      return;
    }
    throw err;
  }

  const ids = [...clusterIds].toSorted();
  for (const name of names.filter((n) => n.endsWith('.md')).toSorted()) {
    const agentPath = path.join(agentsDir, name);
    const content = fs.readFileSync(agentPath, 'utf8');
    const updated = expandGrafanaAgentTools(content, ids);
    if (updated !== content) {
      fs.writeFileSync(agentPath, updated, 'utf8');
      console.log(
        c.green(`Expanded Grafana tools for agent '${name}' (${ids.length})`),
      );
    }
  }
}

// ---------------------------------------------------------------------------
// ArgoCD per-cluster support
// ---------------------------------------------------------------------------

/**
 * Cluster ids become part of the server name `argocd-<id>` and of tool names
 * `mcp__argocd-<id>__<tool>`, so they are limited to letters, digits, and
 * hyphens for the same reason as GRAFANA_CLUSTER_ID_RE. mcp-argocd.sh applies
 * the same check.
 */
const ARGOCD_CLUSTER_ID_RE = /^[a-zA-Z0-9-]+$/;

/**
 * Removes the legacy single-cluster 'argocd' MCP server registration, which
 * was registered from mcp-servers.json and pointed at the cluster tpk selected
 * per session. Runs unconditionally on every install as an upgrade migration;
 * ignores failure (absent on fresh installs).
 *
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 */
export function removeLegacyArgoCdRegistration(
  spawnFn: SpawnFn = defaultSpawn,
): void {
  try {
    spawnFn('claude', ['mcp', 'remove', '-s', 'user', 'argocd']);
    console.log(c.green("Removed legacy 'argocd' MCP registration"));
  } catch {
    // Registration was not present — that is fine
  }
}

/**
 * Reads ~/.config/tpk/argocd-accounts.json (a flat object mapping cluster ids
 * to `{ url, token }`) and returns the sorted ids of the clusters that get a
 * read-only MCP server: those with a valid id, an http(s) `url`, and a
 * non-empty `token`. Clusters failing any check are skipped with a warning
 * that names the cluster, never a token. Returns [] (with a warning) when the
 * file is absent.
 *
 * Throws on malformed JSON or a top level that is not a JSON object, matching
 * loadGrafanaViewerClusters. Error messages never include file contents.
 *
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function loadArgoCdClusters(
  homedir: string = os.homedir(),
  warnFn: WarnFn = defaultWarn,
): string[] {
  const accountsPath = path.join(
    homedir,
    '.config',
    'tpk',
    'argocd-accounts.json',
  );

  let raw: string;
  try {
    raw = fs.readFileSync(accountsPath, 'utf8');
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      warnFn(
        'Warning: ~/.config/tpk/argocd-accounts.json not found -- skipping ArgoCD MCP setup',
      );
      return [];
    }
    throw err;
  }

  const modeStr = readFileModeOctal(accountsPath);
  if (modeStr !== null && (modeStr.replace(/^0+/, '') || '0') !== '600') {
    warnFn(
      `Warning: ~/.config/tpk/argocd-accounts.json mode is ${modeStr}; recommended mode is 0600.\n` +
        `Run: chmod 600 ~/.config/tpk/argocd-accounts.json\n` +
        `The wrapper will refuse to read this file at MCP server boot until the mode is fixed.`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    // SECURITY: report the error type only — JSON errors can quote the
    // offending text, which may contain a token.
    const kind = err instanceof Error ? err.constructor.name : typeof err;
    throw new Error(
      `argocd-accounts.json: invalid JSON in ${accountsPath} (${kind})`,
      { cause: err },
    );
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(
      `argocd-accounts.json: ${accountsPath} must be a flat JSON object mapping cluster ids to {url, token}`,
    );
  }

  const ids: string[] = [];
  for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!ARGOCD_CLUSTER_ID_RE.test(id)) {
      warnFn(
        `Warning: ArgoCD cluster id '${id}' contains characters outside [a-zA-Z0-9-] -- skipping its MCP server`,
      );
      continue;
    }
    const entry =
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    const url = entry['url'];
    const token = entry['token'];
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url.trim())) {
      warnFn(
        `Warning: ArgoCD cluster '${id}' has no http(s) url -- skipping its MCP server`,
      );
      continue;
    }
    if (typeof token !== 'string' || token.trim() === '') {
      // SECURITY: identify the offending entry by id only, never by value.
      warnFn(
        `Warning: ArgoCD cluster '${id}' has no token -- skipping its MCP server`,
      );
      continue;
    }
    ids.push(id);
  }

  return ids.toSorted();
}

/**
 * Registers one read-only `argocd-<id>` MCP server per cluster id. Only
 * ARGOCD_CLUSTER is passed as env; the wrapper resolves the url and token from
 * argocd-accounts.json at boot, so no token reaches ~/.claude.json. Each
 * registration is removed first so re-runs are idempotent.
 *
 * @param clusterIds - Validated ids from loadArgoCdClusters.
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 * @returns Set of successfully registered cluster ids.
 */
export function registerArgoCdClusters(
  clusterIds: string[],
  homedir: string = os.homedir(),
  spawnFn: SpawnFn = defaultSpawn,
): Set<string> {
  const wrapperPath = path.join(
    homedir,
    '.claude',
    'wrappers',
    'mcp-argocd.sh',
  );
  const registered = new Set<string>();

  for (const id of clusterIds) {
    try {
      spawnFn('claude', ['mcp', 'remove', '-s', 'user', `argocd-${id}`]);
    } catch {
      // Not previously registered — fine
    }

    try {
      spawnFn('claude', [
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
      ]);
      console.log(c.green(`MCP server 'argocd-${id}' added`));
      registered.add(id);
    } catch {
      console.log(c.red(`Failed to add MCP server 'argocd-${id}'`));
    }
  }

  return registered;
}

/**
 * Removes `argocd-<id>` registrations whose id is not in desiredIds.
 *
 * @param desiredIds - The set of cluster ids currently registered.
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function removeStaleArgoCdRegistrations(
  desiredIds: Set<string>,
  homedir: string = os.homedir(),
  spawnFn: SpawnFn = defaultSpawn,
  warnFn: WarnFn = defaultWarn,
): void {
  removeStalePrefixedRegistrations(
    'argocd',
    'ArgoCD',
    desiredIds,
    homedir,
    spawnFn,
    warnFn,
  );
}

/**
 * Sets the installed ~/.claude/settings.json allow-list to exactly one
 * `mcp__argocd-<id>__*` entry per registered cluster. Whole-server approval
 * is safe because every server runs with MCP_READ_ONLY=true, which drops all
 * of argocd-mcp's write tools. Also drops any `mcp__argocd__<tool>` entries
 * left over from the single-cluster server.
 *
 * @param clusterIds - The set of successfully registered cluster ids.
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function updateArgoCdAllowList(
  clusterIds: Set<string>,
  homedir: string = os.homedir(),
  warnFn: WarnFn = defaultWarn,
): void {
  const ARGOCD_CLUSTER_PATTERN_RE = /^mcp__argocd-[a-zA-Z0-9-]+__\*$/;
  rewriteManagedAllowList(
    'ArgoCD',
    (tool) =>
      tool.startsWith('mcp__argocd__') || ARGOCD_CLUSTER_PATTERN_RE.test(tool),
    new Set([...clusterIds].map((id) => `mcp__argocd-${id}__*`)),
    homedir,
    warnFn,
  );
}

// ---------------------------------------------------------------------------
// Slack plugin
// ---------------------------------------------------------------------------

/** Plugin name in the official marketplace. */
const SLACK_PLUGIN = 'slack';

/** GitHub source of the official Claude Code plugin marketplace. */
const OFFICIAL_MARKETPLACE_SOURCE = 'anthropics/claude-plugins-official';

/**
 * Installs the Slack plugin (`slack@claude-plugins-official`) at user scope.
 * The plugin registers Slack's hosted MCP server and authenticates through
 * OAuth on first use, so the installer handles no credentials and cannot
 * restrict the plugin to read-only access. For that reason the plugin's tools
 * are not added to the settings.json allow-list.
 *
 * `--marketplace` adds the official marketplace first when it is not yet
 * known, so a fresh install works; re-running is a no-op once the plugin is
 * installed. Installation is best-effort: a failure (for example no network or
 * no GitHub access) prints a warning with the manual command and does not
 * abort the install.
 *
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 * @returns true when the plugin is installed, false when installation failed.
 */
export function installSlackPlugin(
  spawnFn: SpawnFn = defaultSpawn,
  warnFn: WarnFn = defaultWarn,
): boolean {
  try {
    spawnFn('claude', [
      'plugin',
      'install',
      SLACK_PLUGIN,
      '--marketplace',
      OFFICIAL_MARKETPLACE_SOURCE,
      '-s',
      'user',
    ]);
  } catch {
    warnFn(
      `Warning: failed to install the Slack plugin -- run: claude plugin install ${SLACK_PLUGIN}@claude-plugins-official`,
    );
    return false;
  }
  console.log(c.green("Slack plugin 'slack' installed"));
  return true;
}

/**
 * Server names become part of tool names `mcp__<name>__<tool>`, so they are
 * limited to letters, digits, and hyphens for the same reason as
 * GRAFANA_CLUSTER_ID_RE.
 */
const SLACK_SERVER_NAME_RE = /^[a-zA-Z0-9-]+$/;

/** Server name used when slack.json selects `mcp` without a `name`. */
const DEFAULT_SLACK_SERVER_NAME = 'slack';

/**
 * Where Slack's MCP tools come from, as chosen in ~/.config/tpk/slack.json:
 * - `plugin`: the official plugin's own server (Slack's hosted MCP).
 * - `mcp`: a remote HTTP MCP server at `url`, registered as `name`, for
 *   example an organization's own Slack MCP gateway. The plugin is still
 *   installed for its skills and commands.
 * - `none`: no Slack setup.
 */
export type SlackConfig =
  | { provider: 'plugin' }
  | { provider: 'mcp'; name: string; url: string }
  | { provider: 'none' };

/**
 * Reads ~/.config/tpk/slack.json. An absent file selects `plugin`. A file that
 * cannot be used (invalid JSON, unknown provider, invalid `name` or `url`)
 * selects `none` with a warning, so a broken config never installs something
 * the user did not choose. Warnings never include the `url` value.
 *
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function loadSlackConfig(
  homedir: string = os.homedir(),
  warnFn: WarnFn = defaultWarn,
): SlackConfig {
  const configPath = path.join(homedir, '.config', 'tpk', 'slack.json');
  const skip = (reason: string): SlackConfig => {
    warnFn(
      `Warning: ~/.config/tpk/slack.json ${reason} -- skipping Slack setup`,
    );
    return { provider: 'none' };
  };

  let raw: string;
  try {
    raw = fs.readFileSync(configPath, 'utf8');
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      return { provider: 'plugin' };
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return skip('is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return skip('must be a JSON object');
  }

  const entry = parsed as Record<string, unknown>;
  const provider = entry['provider'] ?? 'plugin';
  switch (provider) {
    case 'plugin':
      return { provider: 'plugin' };
    case 'none':
      return { provider: 'none' };
    case 'mcp': {
      const name = entry['name'] ?? DEFAULT_SLACK_SERVER_NAME;
      if (typeof name !== 'string' || !SLACK_SERVER_NAME_RE.test(name)) {
        return skip(
          "has a 'name' with characters outside [a-zA-Z0-9-] (it becomes part of tool names)",
        );
      }
      const url = entry['url'];
      if (typeof url !== 'string' || !isHttpsUrl(url)) {
        return skip("needs an https 'url' when provider is 'mcp'");
      }
      return { provider: 'mcp', name, url };
    }
    default:
      return skip("has an unknown 'provider' (use plugin, mcp, or none)");
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Registers a remote HTTP Slack MCP server at user scope. When ~/.claude.json
 * already holds `name` with the same type and url, nothing is changed:
 * removing and re-adding the server could discard its stored sign-in. A
 * registration under `name` with a different url or type is replaced.
 *
 * The server is not added to the settings.json allow-list: Slack MCP servers
 * can post messages, so Claude Code asks before each call. Output names the
 * server only, never the url.
 *
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 * @returns true when the server is registered, false when `claude mcp add` failed.
 */
export function registerSlackMcpServer(
  config: { name: string; url: string },
  homedir: string = os.homedir(),
  spawnFn: SpawnFn = defaultSpawn,
): boolean {
  const { name, url } = config;
  const existing = readUserMcpServers(homedir)?.[name];

  if (existing !== undefined) {
    const entry =
      typeof existing === 'object' && existing !== null
        ? (existing as Record<string, unknown>)
        : {};
    if (entry['type'] === 'http' && entry['url'] === url) {
      console.log(c.green(`MCP server '${name}' already configured, skipping`));
      return true;
    }
    try {
      spawnFn('claude', ['mcp', 'remove', '-s', 'user', name]);
    } catch {
      // Removal failed; the add below reports the outcome
    }
  }

  try {
    spawnFn('claude', [
      'mcp',
      'add',
      '-s',
      'user',
      '-t',
      'http',
      '--',
      name,
      url,
    ]);
  } catch {
    console.log(c.red(`Failed to add MCP server '${name}'`));
    return false;
  }
  console.log(c.green(`MCP server '${name}' added`));
  return true;
}

/**
 * Sets up Slack as chosen in ~/.config/tpk/slack.json (see loadSlackConfig).
 * Every provider except `none` installs the Slack plugin, because its skills
 * and commands name tools without a server prefix and work with any Slack MCP
 * server that offers the same tools. With `mcp`, the plugin's own server stays
 * registered but unauthenticated; the user signs in to the configured server
 * instead.
 *
 * @param homedir - Injectable for testing; defaults to os.homedir().
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function installSlack(
  homedir: string = os.homedir(),
  spawnFn: SpawnFn = defaultSpawn,
  warnFn: WarnFn = defaultWarn,
): void {
  const config = loadSlackConfig(homedir, warnFn);
  if (config.provider === 'none') {
    console.log(c.yellow('Skipping Slack setup'));
    return;
  }

  installSlackPlugin(spawnFn, warnFn);

  if (
    config.provider === 'mcp' &&
    registerSlackMcpServer(config, homedir, spawnFn)
  ) {
    console.log(
      c.blue(
        `Slack tools come from MCP server '${config.name}': sign in to it with /mcp. ` +
          "The Slack plugin's own server stays unauthenticated; its skills use '" +
          config.name +
          "'.",
      ),
    );
  }
}

export function installMcpServers(repoRoot: string): void {
  // Check claude CLI availability
  try {
    execFileSync('claude', ['--version'], { stdio: 'pipe' });
  } catch {
    console.log(c.yellow('Skipping MCP server setup (claude CLI not found)'));
    return;
  }

  const stamps = readStamps(STAMPS_PATH);
  const updatedStamps: Record<string, string> = { ...stamps };

  const servers = loadMcpServers(repoRoot);

  // Collect wrapper server names for stale stamp cleanup after the loop.
  const wrapperServerNames = new Set(
    servers.filter((s) => s.wrapper !== undefined).map((s) => s.name),
  );

  console.log(c.blue('Configuring MCP servers (user scope)...'));

  for (const server of servers) {
    if (server.wrapper !== undefined) {
      // Wrapper-based servers: stamp-aware skip or remove-then-re-add.
      const signature = computeConfigSignature(server, repoRoot);

      if (stamps[server.name] === signature) {
        // Stamp matches — check that the registration is actually present.
        try {
          execFileSync('claude', ['mcp', 'get', server.name], {
            stdio: 'pipe',
          });
          console.log(
            c.green(`MCP server '${server.name}' already configured, skipping`),
          );
          continue;
        } catch {
          // Stamp is current but registration is missing — re-add without removing first.
          console.log(
            c.yellow(
              `MCP server '${server.name}' stamp is current but registration is missing, re-adding`,
            ),
          );
        }
      } else {
        // Stamp is absent or stale — remove any existing registration and re-add.
        try {
          execFileSync('claude', ['mcp', 'remove', server.name], {
            stdio: 'pipe',
          });
        } catch {
          // Server was not registered — that is fine, proceed to add
        }
      }

      // Check prereq
      if (server.prereq !== undefined) {
        try {
          fs.statSync(expandVars(server.prereq));
        } catch (err: unknown) {
          if (
            err instanceof Error &&
            (err as NodeJS.ErrnoException).code === 'ENOENT'
          ) {
            // prereq check is advisory: warn if missing, but always proceed to add
            console.log(
              c.yellow(
                `Warning: ${expandVars(server.prereq)} not found -- ${server.name} MCP will fail until this file is created`,
              ),
            );
          }
        }
      }

      // Add the server
      try {
        execFileSync(
          'claude',
          ['mcp', 'add', ...buildAddArgs(server, repoRoot)],
          {
            stdio: 'pipe',
          },
        );
        updatedStamps[server.name] = signature;
        console.log(c.green(`MCP server '${server.name}' added`));
      } catch {
        delete updatedStamps[server.name];
        console.log(c.red(`Failed to add MCP server '${server.name}'`));
      }
    } else {
      // Command-based servers: skip if already configured
      try {
        execFileSync('claude', ['mcp', 'get', server.name], { stdio: 'pipe' });
        console.log(
          c.green(`MCP server '${server.name}' already configured, skipping`),
        );
        continue;
      } catch {
        // Not yet configured — proceed
      }

      // Check prereq
      if (server.prereq !== undefined) {
        try {
          fs.statSync(expandVars(server.prereq));
        } catch (err: unknown) {
          if (
            err instanceof Error &&
            (err as NodeJS.ErrnoException).code === 'ENOENT'
          ) {
            // prereq check is advisory: warn if missing, but always proceed to add
            console.log(
              c.yellow(
                `Warning: ${expandVars(server.prereq)} not found -- ${server.name} MCP will fail until this file is created`,
              ),
            );
          }
        }
      }

      // Add the server
      try {
        execFileSync(
          'claude',
          ['mcp', 'add', ...buildAddArgs(server, repoRoot)],
          {
            stdio: 'pipe',
          },
        );
        console.log(c.green(`MCP server '${server.name}' added`));
      } catch {
        console.log(c.red(`Failed to add MCP server '${server.name}'`));
      }
    }
  }

  // Remove stale stamps for servers no longer in the config.
  for (const key of Object.keys(updatedStamps)) {
    if (!wrapperServerNames.has(key)) {
      delete updatedStamps[key];
    }
  }

  writeStamps(STAMPS_PATH, updatedStamps);

  // Runs after wrapper-copy completes (installDir in main.ts ran before us).
  assertWrappersDirNotWorldWritable(); // V-5: warn if wrappers dir is group/world-writable

  // GitHub MCP servers are not registered; remove any left by earlier installs.
  removeLegacyGithubRegistration(); // unconditional upgrade migration
  removeGithubWrapperServers();

  // Grafana per-cluster registration sequence (read-only, one server per
  // cluster with a viewer_token), plus agent `tools:` expansion. The settings
  // merge and agent copy ran
  // before us (installClaudeWhitelist in main.ts), so we edit installed files.
  removeLegacyGrafanaRegistration(); // unconditional upgrade migration
  const grafanaIds = registerGrafanaClusters(loadGrafanaViewerClusters());
  removeStaleGrafanaRegistrations(grafanaIds); // clean even when empty
  updateGrafanaAllowList(grafanaIds); // clean even when empty
  updateGrafanaAgentTools(grafanaIds); // expand placeholder even when empty

  // ArgoCD per-cluster registration sequence (read-only, one server per
  // cluster in argocd-accounts.json). Same shape as the Grafana sequence; no
  // agent restricts its tools to ArgoCD, so there is no `tools:` expansion.
  removeLegacyArgoCdRegistration(); // unconditional upgrade migration
  const argoCdIds = registerArgoCdClusters(loadArgoCdClusters());
  removeStaleArgoCdRegistrations(argoCdIds); // clean even when empty
  updateArgoCdAllowList(argoCdIds); // clean even when empty

  // Slack ships as a Claude Code plugin, not as an entry in mcp-servers.json.
  // ~/.config/tpk/slack.json can point its tools at another Slack MCP server.
  installSlack();
}
