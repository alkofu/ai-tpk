import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { localModelSettings, resolveLocalModel } from './local-model.js';

describe('localModelSettings', () => {
  const settings = localModelSettings({
    endpoint: 'http://localhost:11434',
    model: 'local-model:latest',
  }) as { env: Record<string, string> };

  it('points Claude Code at the endpoint with a placeholder credential', () => {
    assert.equal(settings.env['ANTHROPIC_BASE_URL'], 'http://localhost:11434');
    assert.ok(settings.env['ANTHROPIC_AUTH_TOKEN']);
    assert.equal(settings.env['ANTHROPIC_API_KEY'], '');
  });

  it('maps every model alias to the one served model', () => {
    for (const alias of ['OPUS', 'SONNET', 'HAIKU']) {
      assert.equal(
        settings.env[`ANTHROPIC_DEFAULT_${alias}_MODEL`],
        'local-model:latest',
      );
    }
  });

  it('turns the model-fit advisor hook off', () => {
    assert.equal(settings.env['MODEL_FIT_ADVISOR_DISABLE'], '1');
  });
});

function fakeFetch(
  body: unknown,
  init: { ok?: boolean; status?: number } = {},
): typeof fetch {
  return (async () => ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  })) as unknown as typeof fetch;
}

describe('resolveLocalModel', () => {
  const endpoint = 'http://localhost:11434';

  it('returns the given model without asking the endpoint', async () => {
    const refuse = (async () => {
      throw new Error('should not be called');
    }) as unknown as typeof fetch;
    const result = await resolveLocalModel({ endpoint, model: 'm' }, refuse);
    assert.deepEqual(result, { endpoint, model: 'm' });
  });

  it('uses the only model the endpoint lists', async () => {
    const result = await resolveLocalModel(
      { endpoint },
      fakeFetch({ models: [{ name: 'only-model:latest' }] }),
    );
    assert.deepEqual(result, { endpoint, model: 'only-model:latest' });
  });

  it('asks /api/tags once, tolerating a trailing slash on the endpoint', async () => {
    const urls: string[] = [];
    const spy = (async (url: string) => {
      urls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({ models: [{ name: 'm' }] }),
      };
    }) as unknown as typeof fetch;
    await resolveLocalModel({ endpoint: `${endpoint}/` }, spy);
    assert.deepEqual(urls, [`${endpoint}/api/tags`]);
  });

  it('fails and names the models when the endpoint lists several', async () => {
    await assert.rejects(
      resolveLocalModel(
        { endpoint },
        fakeFetch({ models: [{ name: 'a' }, { name: 'b' }] }),
      ),
      /lists 2 models \(a, b\).*--local-model/,
    );
  });

  it('fails when the endpoint lists no models', async () => {
    await assert.rejects(
      resolveLocalModel({ endpoint }, fakeFetch({ models: [] })),
      /lists no models/,
    );
  });

  it('fails when the response has no models array', async () => {
    await assert.rejects(
      resolveLocalModel({ endpoint }, fakeFetch({})),
      /lists no models/,
    );
  });

  it('fails with a hint when the endpoint answers with an error status', async () => {
    await assert.rejects(
      resolveLocalModel(
        { endpoint },
        fakeFetch({}, { ok: false, status: 404 }),
      ),
      /HTTP 404.*--local-model/,
    );
  });

  it('fails with a hint when the endpoint is unreachable', async () => {
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    await assert.rejects(
      resolveLocalModel({ endpoint }, down),
      /fetch failed.*--local-model/,
    );
  });

  it('detects the model from a real HTTP server', async () => {
    const server = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(
        req.url === '/api/tags'
          ? JSON.stringify({ models: [{ name: 'served-model' }] })
          : '{}',
      );
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    try {
      const { port } = server.address() as AddressInfo;
      const live = `http://127.0.0.1:${port}`;
      const result = await resolveLocalModel({ endpoint: live });
      assert.deepEqual(result, { endpoint: live, model: 'served-model' });
    } finally {
      server.close();
    }
  });
});
