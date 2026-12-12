import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { parse as parseYaml } from 'yaml';
import { c } from '../colors.js';
import {
  type SpawnFn,
  type WarnFn,
  defaultSpawn,
  defaultWarn,
  readFileModeOctal,
  removeStalePrefixedRegistrations,
  rewriteManagedAllowList,
} from './shared.js';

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
