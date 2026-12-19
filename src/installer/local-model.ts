/** A self-hosted, Anthropic-compatible endpoint and the model it serves. */
export interface LocalModel {
  endpoint: string;
  model: string;
}

/** What the command line asked for; the model is detected when it is absent. */
export interface LocalModelOptions {
  endpoint: string;
  model?: string;
}

/** Ollama's default address. */
export const DEFAULT_LOCAL_ENDPOINT = 'http://localhost:11434';

const DETECT_TIMEOUT_MS = 5000;

/**
 * Fills in the model when the command line left it out by asking the endpoint
 * which models it serves (Ollama's `GET /api/tags`). Succeeds only when the
 * endpoint serves exactly one model; otherwise throws with a message that says
 * what to pass instead.
 */
export async function resolveLocalModel(
  { endpoint, model }: LocalModelOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<LocalModel> {
  if (model !== undefined) return { endpoint, model };

  const url = `${endpoint.replace(/\/+$/, '')}/api/tags`;
  const hint = 'Start the server, or pass --local-model <id>.';

  let names: string[];
  try {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(DETECT_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const body = (await response.json()) as {
      models?: { name?: unknown }[];
    };
    names = (body.models ?? []).flatMap((m) =>
      typeof m.name === 'string' ? [m.name] : [],
    );
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Could not list the models served at ${url} (${reason}). ${hint}`,
      { cause: err },
    );
  }

  if (names.length === 1) return { endpoint, model: names[0] as string };
  if (names.length === 0) {
    throw new Error(
      `${url} lists no models. Pull one, or pass --local-model <id>.`,
    );
  }
  throw new Error(
    `${url} lists ${names.length} models (${names.join(', ')}). Pass --local-model <id> to choose one.`,
  );
}

/**
 * Placeholder credential for an endpoint that does not check one. Claude Code
 * refuses to start without some auth value.
 */
const PLACEHOLDER_AUTH_TOKEN = 'ollama';

/**
 * Settings that point Claude Code at a self-hosted endpoint and map the opus,
 * sonnet, and haiku aliases (used by the `model` setting and agent `model:`
 * fields) to the one model it serves. The model-fit advisor hook is turned off
 * because its tier advice assumes Claude models and it makes an extra model
 * call on every session's first prompt.
 */
export function localModelSettings({
  endpoint,
  model,
}: LocalModel): Record<string, unknown> {
  return {
    env: {
      ANTHROPIC_BASE_URL: endpoint,
      ANTHROPIC_AUTH_TOKEN: PLACEHOLDER_AUTH_TOKEN,
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_DEFAULT_OPUS_MODEL: model,
      ANTHROPIC_DEFAULT_SONNET_MODEL: model,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
      MODEL_FIT_ADVISOR_DISABLE: '1',
    },
  };
}
