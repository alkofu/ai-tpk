import { c } from './colors.js';
import { INSTALL_PROFILES, type InstallProfile } from './constants.js';
import {
  DEFAULT_LOCAL_ENDPOINT,
  type LocalModelOptions,
} from './local-model.js';

export const VALID_TARGET_AGENTS = ['claude'] as const;
export type TargetAgent = (typeof VALID_TARGET_AGENTS)[number];

export interface ParsedArgs {
  targetAgent: TargetAgent;
  profile: InstallProfile;
  localModel?: LocalModelOptions;
}

const USAGE = `Usage: ./install.sh [options]

Install AI TPK to your home directory.

Claude Code:
  - Whitelisted paths: settings.json, CLAUDE.md, skills/, agents/, references/
  - MCP servers: kubernetes, cloudwatch (user scope, via claude mcp add)

Options:
  --target-agent <name>   Target agent to install for (default: claude). Valid values: claude
  --profile <name>        What to install (default: full). Valid values: full, lite.
                          lite leaves out the Dungeon Master pipeline agents, the
                          commands that route into them, and the references only they load.
  --local-endpoint <url>  Point Claude Code at a self-hosted, Anthropic-compatible endpoint
                          (default: ${DEFAULT_LOCAL_ENDPOINT}).
  --local-model <id>      Model the endpoint serves; the opus, sonnet, and haiku aliases
                          are mapped to it. Default: the only model the endpoint lists
                          (Ollama's /api/tags); the install stops if it lists none or several.
                          Either option turns this on. The settings go into
                          ~/.claude/settings.json and stay there until you remove them.
  --help, -h              Show this help message`;

function fail(message: string): never {
  process.stderr.write(`${c.red(`Error: ${message}`)}\n`);
  process.stderr.write("Run './install.sh --help' for usage information.\n");
  return process.exit(1);
}

function requireValue(flag: string, value: string | undefined): string {
  if (value === undefined || value.startsWith('--')) {
    return fail(`${flag} requires a value`);
  }
  return value;
}

export function parseArgs(argv: string[]): ParsedArgs {
  let targetAgent: TargetAgent = 'claude';
  let profile: InstallProfile = 'full';
  let localEndpoint: string | undefined;
  let localModelId: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    switch (flag) {
      case '--help':
      case '-h':
        console.log(USAGE);
        process.exit(0);
        break;
      case '--target-agent': {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith('--')) {
          process.stderr.write(
            `${c.red('Error: --target-agent requires a value')}\n`,
          );
          process.stderr.write(
            "Run './install.sh --help' for usage information.\n",
          );
          process.exit(1);
        }
        if (!(VALID_TARGET_AGENTS as readonly string[]).includes(value)) {
          process.stderr.write(
            `${c.red(`Error: Invalid --target-agent value '${value}'. Valid values: ${VALID_TARGET_AGENTS.join(', ')}`)}\n`,
          );
          process.stderr.write(
            "Run './install.sh --help' for usage information.\n",
          );
          process.exit(1);
        }
        targetAgent = value as TargetAgent;
        i++;
        break;
      }
      case '--profile': {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith('--')) {
          process.stderr.write(
            `${c.red('Error: --profile requires a value')}\n`,
          );
          process.stderr.write(
            "Run './install.sh --help' for usage information.\n",
          );
          process.exit(1);
        }
        if (!(INSTALL_PROFILES as readonly string[]).includes(value)) {
          process.stderr.write(
            `${c.red(`Error: Invalid --profile value '${value}'. Valid values: ${INSTALL_PROFILES.join(', ')}`)}\n`,
          );
          process.stderr.write(
            "Run './install.sh --help' for usage information.\n",
          );
          process.exit(1);
        }
        profile = value as InstallProfile;
        i++;
        break;
      }
      case '--local-endpoint': {
        localEndpoint = requireValue(flag, argv[i + 1]);
        try {
          const url = new URL(localEndpoint);
          if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new Error('not http(s)');
          }
        } catch {
          fail(
            `Invalid --local-endpoint value '${localEndpoint}'. Expected an http:// or https:// URL`,
          );
        }
        i++;
        break;
      }
      case '--local-model': {
        localModelId = requireValue(flag, argv[i + 1]);
        if (/\s/.test(localModelId)) {
          fail(
            `Invalid --local-model value '${localModelId}'. It contains whitespace`,
          );
        }
        i++;
        break;
      }
      default:
        process.stderr.write(`${c.red(`Error: Unknown option ${flag}`)}\n`);
        process.stderr.write(
          "Run './install.sh --help' for usage information.\n",
        );
        process.exit(1);
    }
  }

  if (localEndpoint !== undefined || localModelId !== undefined) {
    return {
      targetAgent,
      profile,
      localModel: {
        endpoint: localEndpoint ?? DEFAULT_LOCAL_ENDPOINT,
        ...(localModelId !== undefined && { model: localModelId }),
      },
    };
  }
  return { targetAgent, profile };
}
