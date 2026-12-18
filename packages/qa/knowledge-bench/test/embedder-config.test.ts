// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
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
      config: { provider: 'ollama', apiKey: 'ollama', model: 'bge-m3' },
    });
    expect(
      resolveEmbedderConfig({ OS_AI_EMBEDDER_PROVIDER: 'openai', OS_AI_EMBEDDER_API_KEY: 'k', OS_AI_EMBEDDER_BASE_URL: 'http://x' }),
    ).toEqual({ kind: 'configured', config: { provider: 'openai', apiKey: 'k' } });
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
      config: { provider: 'custom', apiKey: 'k', baseUrl: 'http://gpu-box:11434/v1', dimensions: 1024, batchSize: 16 },
    });
  });

  it('what a reading says about the embedder never carries the key or the full endpoint', () => {
    const d = describeEmbedder(
      { provider: 'custom', apiKey: 'sk-secret-value', baseUrl: 'https://gw.example.test/v1?token=abc' },
      { model: 'm', dimensions: 8 },
    );
    expect(d).toEqual({ provider: 'custom', model: 'm', dimensions: 8, endpointHost: 'gw.example.test' });
    expect(JSON.stringify(d)).not.toMatch(/sk-secret-value|token=abc/);
  });
});
