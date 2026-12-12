import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { c } from '../colors.js';
import {
  removeLegacyArgoCdRegistration,
  loadArgoCdClusters,
  registerArgoCdClusters,
  removeStaleArgoCdRegistrations,
  updateArgoCdAllowList,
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
import { expandVars, loadMcpServers, buildAddArgs } from './servers-file.js';
import { assertWrappersDirNotWorldWritable } from './shared.js';
import { installSlack } from './slack.js';
import {
  STAMPS_PATH,
  computeConfigSignature,
  readStamps,
  writeStamps,
} from './stamps.js';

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
