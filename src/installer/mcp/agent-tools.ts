import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { c } from '../colors.js';

/**
 * Returns `content` with `placeholder` on the frontmatter `tools:` line
 * replaced by `toolFor(id)` for each id (in the given order), or removed when
 * there are none. The line's quoting style and the order of the other entries
 * are preserved. Returns `content` unchanged when it has no frontmatter, no
 * `tools:` line, or no placeholder.
 */
export function expandToolsPlaceholder(
  content: string,
  placeholder: string,
  ids: string[],
  toolFor: (id: string) => string,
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
  if (!entries.includes(placeholder)) return content;

  const expanded = entries.flatMap((e) =>
    e === placeholder ? ids.map(toolFor) : [e],
  );
  const newLine = `tools: ${quote}${expanded.join(', ')}${quote}`;

  // Offsets: frontmatter body starts after the opening "---\n" (4 chars).
  const lineStart = 4 + toolsLine.index;
  const lineEnd = lineStart + toolsLine[0].length;
  return content.slice(0, lineStart) + newLine + content.slice(lineEnd);
}

/**
 * Applies expandToolsPlaceholder to every installed agent in
 * ~/.claude/agents/, so agents that restrict their tools can reach the
 * per-cluster servers (Claude Code allows no wildcard in the server-name
 * segment, so `mcp__<service>-*__*` would match nothing). The agents directory
 * is re-copied from the repo on every install, so the placeholder is always
 * present to expand.
 *
 * @param placeholder - The `tools:` entry to expand.
 * @param ids - The set of successfully registered cluster ids.
 * @param toolFor - Maps a cluster id to its `tools:` entry.
 * @param label - Service name used in the log line.
 * @param homedir - Injectable for testing; defaults to os.homedir().
 */
export function updateAgentToolsPlaceholder(
  placeholder: string,
  ids: Set<string>,
  toolFor: (id: string) => string,
  label: string,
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

  const sortedIds = [...ids].toSorted();
  for (const name of names.filter((n) => n.endsWith('.md')).toSorted()) {
    const agentPath = path.join(agentsDir, name);
    const content = fs.readFileSync(agentPath, 'utf8');
    const updated = expandToolsPlaceholder(
      content,
      placeholder,
      sortedIds,
      toolFor,
    );
    if (updated !== content) {
      fs.writeFileSync(agentPath, updated, 'utf8');
      console.log(
        c.green(
          `Expanded ${label} tools for agent '${name}' (${sortedIds.length})`,
        ),
      );
    }
  }
}
