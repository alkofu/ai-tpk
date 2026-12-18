import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { c } from '../colors.js';
import {
  removeLegacyArgoCdRegistration,
  loadArgoCdClusters,
  registerArgoCdClusters,
  removeStaleArgoCdRegistrations,
  updateArgoCdAllowList,
  updateArgoCdAgentTools,
} from './argocd.js';
import {
  removeLegacyGithubRegistration,
  removeGithubWrapperServers,
} from './github.js';
import {
  removeLegacyGrafanaRegistration,
  loadGrafanaViewerClusters,
  registerGrafanaClusters,
  removeStaleGrafanaRegistrations,
  updateGrafanaAllowList,
  updateGrafanaAgentTools,
} from './grafana.js';
import {
  expandVars,
  loadMcpServers,
  buildAddArgs,
  type McpServerConfig,
} from './servers-file.js';
import {
  assertWrappersDirNotWorldWritable,
  defaultSpawn,
  defaultWarn,
  warnShadowedUserServers,
  type SpawnFn,
  type WarnFn,
} from './shared.js';
import { installSlack } from './slack.js';
import {
  STAMPS_PATH,
  computeConfigSignature,
  readStamps,
  writeStamps,
} from './stamps.js';

/**
 * Advisory prereq check: warns when the server's prereq file is missing, but
 * never blocks the add.
 *
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 */
export function warnIfPrereqMissing(
  server: McpServerConfig,
  warnFn: WarnFn = defaultWarn,
): void {
  if (server.prereq === undefined) return;
  try {
    fs.statSync(expandVars(server.prereq));
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err as NodeJS.ErrnoException).code === 'ENOENT'
    ) {
      warnFn(
        `Warning: ${expandVars(server.prereq)} not found -- ${server.name} MCP will fail until this file is created`,
      );
    }
  }
}

/**
 * Runs the prereq check, then registers the server via `claude mcp add` and
 * logs the outcome.
 *
 * @param spawnFn - Injectable for testing; defaults to execFileSync.
 * @param warnFn - Injectable for testing; defaults to console.log yellow.
 * @returns true if the add succeeded, false otherwise.
 */
export function addMcpServer(
  server: McpServerConfig,
  repoRoot: string,
  spawnFn: SpawnFn = defaultSpawn,
  warnFn: WarnFn = defaultWarn,
): boolean {
  warnIfPrereqMissing(server, warnFn);

  try {
    spawnFn('claude', ['mcp', 'add', ...buildAddArgs(server, repoRoot)]);
    console.log(c.green(`MCP server '${server.name}' added`));
    return true;
  } catch {
    console.log(c.red(`Failed to add MCP server '${server.name}'`));
    return false;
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

      if (addMcpServer(server, repoRoot)) {
        updatedStamps[server.name] = signature;
      } else {
        delete updatedStamps[server.name];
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

      addMcpServer(server, repoRoot);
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

  // A local-scope server with the same name replaces the installed one (and
  // its wrapper's hardening) in that project.
  warnShadowedUserServers(
    servers.filter((s) => s.scope === 'user').map((s) => s.name),
  );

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
  // cluster in argocd-accounts.json). Same shape as the Grafana sequence,
  // including the agent `tools:` expansion.
  removeLegacyArgoCdRegistration(); // unconditional upgrade migration
  const argoCdIds = registerArgoCdClusters(loadArgoCdClusters());
  removeStaleArgoCdRegistrations(argoCdIds); // clean even when empty
  updateArgoCdAllowList(argoCdIds); // clean even when empty
  updateArgoCdAgentTools(argoCdIds); // expand placeholder even when empty

  // Slack ships as a Claude Code plugin, not as an entry in mcp-servers.json.
  // ~/.config/tpk/slack.json can point its tools at another Slack MCP server.
  installSlack();
}
