import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { c } from '../colors.js';
import type { McpServerConfig } from './servers-file.js';

// Path where install stamps are persisted across runs.
export const STAMPS_PATH = path.join(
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
