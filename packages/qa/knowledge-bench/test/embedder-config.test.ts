// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import { KnowledgeServicePlugin } from '@objectstack/service-knowledge';
import { SettingsServicePlugin } from '@objectstack/service-settings';
import { EMBEDDER_SERVICE, type IEmbedder } from '@objectstack/spec/contracts';
import { buildEmbedder, redactKey } from '../src/bench.js';
import { describeEmbedder, resolveEmbedderConfig } from '../src/embedder-config.js';

describe('the operator-supplied embedder, read from OS_AI_EMBEDDER_*', () => {
  it('no provider, or provider none, is "not configured" and not an operator error', () => {
    expect(resolveEmbedderConfig({})).toMatchObject({ kind: 'unconfigured', misconfigured: false });
    expect(resolveEmbedderConfig({ OS_AI_EMBEDDER_PROVIDER: ' ' })).toMatchObject({ kind: 'unconfigured', misconfigured: false });
    expect(resolveEmbedderConfig({ OS_AI_EMBEDDER_PROVIDER: 'none', OS_AI_EMBEDDER_API_KEY: 'k' })).toMatchObject({
      kind: 'unconfigured',
      misconfigured: false,
    });
  });

  it('a setting that does not hold is an operator error, named', () => {
    expect(resolveEmbedderConfig({ OS_AI_EMBEDDER_PROVIDER: 'cohere' })).toMatchObject({
      misconfigured: true,
      reason: expect.stringMatching(/'cohere'/),
    });
    expect(resolveEmbedderConfig({ OS_AI_EMBEDDER_PROVIDER: 'openai' })).toMatchObject({
      misconfigured: true,
      reason: expect.stringMatching(/OS_AI_EMBEDDER_API_KEY/),
    });
    expect(resolveEmbedderConfig({ OS_AI_EMBEDDER_PROVIDER: 'custom', OS_AI_EMBEDDER_API_KEY: 'k' })).toMatchObject({
      misconfigured: true,
      reason: expect.stringMatching(/OS_AI_EMBEDDER_BASE_URL/),
    });
    expect(
      resolveEmbedderConfig({ OS_AI_EMBEDDER_PROVIDER: 'openai', OS_AI_EMBEDDER_API_KEY: 'k', OS_AI_EMBEDDER_DIMENSIONS: '1.5' }),
    ).toMatchObject({ misconfigured: true, reason: expect.stringMatching(/OS_AI_EMBEDDER_DIMENSIONS/) });
  });

  it('Ollama needs no key; a base URL is read only for custom and azure, as on the settings page', () => {
    expect(resolveEmbedderConfig({ OS_AI_EMBEDDER_PROVIDER: 'ollama', OS_AI_EMBEDDER_MODEL: 'bge-m3' })).toEqual({
      kind: 'configured',
      config: { provider: 'ollama', preset: 'ollama', endpoint: 'http://localhost:11434/v1', apiKey: 'ollama', model: 'bge-m3' },
    });
    expect(
      resolveEmbedderConfig({ OS_AI_EMBEDDER_PROVIDER: 'openai', OS_AI_EMBEDDER_API_KEY: 'k', OS_AI_EMBEDDER_BASE_URL: 'http://x' }),
    ).toEqual({ kind: 'configured', config: { provider: 'openai', preset: 'openai', endpoint: 'https://api.openai.com/v1', apiKey: 'k' } });
    expect(
      resolveEmbedderConfig({
        OS_AI_EMBEDDER_PROVIDER: 'custom',
        OS_AI_EMBEDDER_API_KEY: 'k',
        OS_AI_EMBEDDER_BASE_URL: 'http://gpu-box:11434/v1',
        OS_AI_EMBEDDER_DIMENSIONS: '1024',
        OS_AI_EMBEDDER_BATCH_SIZE: '16',
      }),
    ).toEqual({
      kind: 'configured',
      config: { provider: 'custom', endpoint: 'http://gpu-box:11434/v1', apiKey: 'k', dimensions: 1024, batchSize: 16 },
    });
  });

  it('what a reading says about the embedder never carries the key or the full endpoint', () => {
    const d = describeEmbedder(
      { provider: 'custom', apiKey: 'sk-secret-value', endpoint: 'https://gw.example.test/v1?token=abc' },
      { model: 'm', dimensions: 8 },
    );
    expect(d).toEqual({ provider: 'custom', model: 'm', dimensions: 8, endpointHost: 'gw.example.test' });
    expect(JSON.stringify(d)).not.toMatch(/sk-secret-value|token=abc/);
  });
});

/**
 * The benchmark and a server resolve the SAME `OS_AI_EMBEDDER_*` settings to
 * the same embedder: the server side is a real kernel booting the knowledge
 * service beside the settings service, which reads these names as its
 * `ai.embedder_*` overrides; the bench side is `resolveEmbedderConfig` and
 * `buildEmbedder`. Compared on what the embedder is (id, model, width, input
 * limit) and on what it sends (endpoint, key, model, width, batches).
 */
describe('the bench and a server build the same embedder from the same settings', () => {
  interface Sent { url: string; authorization: string | null; model: string; dimensions?: number; inputs: number }

  function stubProvider(): Sent[] {
    const sent: Sent[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string; headers: Record<string, string> }) => {
      const body = JSON.parse(init.body) as { model: string; dimensions?: number; input: string[] };
      sent.push({
        url,
        authorization: new Headers(init.headers).get('authorization'),
        model: body.model,
        dimensions: body.dimensions,
        inputs: body.input.length,
      });
      return new Response(JSON.stringify({ data: body.input.map(() => ({ embedding: [1, 0] })) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }));
    return sent;
  }

  async function serverEmbedder(env: Record<string, string>): Promise<IEmbedder> {
    const kernel = new LiteKernel();
    kernel.use(new KnowledgeServicePlugin({ enableEventSync: false }));
    kernel.use(new SettingsServicePlugin({ env, registerRoutes: false }));
    await kernel.bootstrap();
    return kernel.getService<IEmbedder>(EMBEDDER_SERVICE);
  }

  async function reading(embedder: IEmbedder, sent: Sent[]) {
    sent.length = 0;
    await embedder.embed(Array.from({ length: 25 }, (_, i) => `text ${i}`));
    return {
      id: embedder.id,
      model: embedder.model,
      dimensions: embedder.dimensions,
      maxInputTokens: embedder.maxInputTokens,
      sent: [...sent],
    };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const cases: Array<[string, Record<string, string>]> = [
    ['a preset ignores a base URL', {
      OS_AI_EMBEDDER_PROVIDER: 'openai',
      OS_AI_EMBEDDER_API_KEY: 'sk-parity',
      OS_AI_EMBEDDER_MODEL: 'text-embedding-3-small',
      OS_AI_EMBEDDER_BASE_URL: 'https://gw.example.test/v1',
    }],
    ["a saved batch size is held to the model's documented cap", {
      OS_AI_EMBEDDER_PROVIDER: 'dashscope',
      OS_AI_EMBEDDER_API_KEY: 'sk-parity',
      OS_AI_EMBEDDER_MODEL: 'text-embedding-v3',
      OS_AI_EMBEDDER_BATCH_SIZE: '64',
    }],
    ['custom takes the base URL, and number keys arrive as text', {
      OS_AI_EMBEDDER_PROVIDER: 'custom',
      OS_AI_EMBEDDER_API_KEY: 'sk-parity',
      OS_AI_EMBEDDER_MODEL: 'my-gateway-model',
      OS_AI_EMBEDDER_BASE_URL: 'https://gw.example.test/v1',
      OS_AI_EMBEDDER_DIMENSIONS: '2',
      OS_AI_EMBEDDER_BATCH_SIZE: '7',
    }],
    ['ollama with no key gets the stand-in key', {
      OS_AI_EMBEDDER_PROVIDER: 'ollama',
      OS_AI_EMBEDDER_MODEL: 'bge-m3',
      OS_AI_EMBEDDER_DIMENSIONS: '2',
    }],
  ];

  for (const [name, env] of cases) {
    it(name, async () => {
      const sent = stubProvider();
      const resolved = resolveEmbedderConfig(env);
      if (resolved.kind !== 'configured') throw new Error(`the bench did not resolve: ${resolved.reason}`);
      const bench = await reading(buildEmbedder(resolved.config), sent);
      const server = await reading(await serverEmbedder(env), sent);
      expect(server).toEqual(bench);
      expect(bench.sent.length).toBeGreaterThan(0);
    });
  }
});

describe("the bench cuts the key out of a failure's text", () => {
  it('a real key is cut out', () => {
    expect(redactKey('sk-secret', 'refused for sk-secret')).toBe('refused for [redacted]');
  });

  it('the Ollama stand-in key is no secret: "ollama" stays in the text', () => {
    expect(redactKey('ollama', 'ollama refused: connect ECONNREFUSED')).toBe('ollama refused: connect ECONNREFUSED');
  });
});
