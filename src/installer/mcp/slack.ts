import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { c } from '../colors.js';
import {
  type SpawnFn,
  type WarnFn,
  defaultSpawn,
  defaultWarn,
  readUserMcpServers,
} from './shared.js';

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
