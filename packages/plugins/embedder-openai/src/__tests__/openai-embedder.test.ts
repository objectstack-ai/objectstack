// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import {
  OpenAIEmbedder,
  createOpenAIEmbedder,
  documentedMaxBatchSize,
  OPENAI_COMPATIBLE_PRESETS,
  OLLAMA_STAND_IN_API_KEY,
  createEmbedderFromSettings,
  embedderSettingsHost,
  resolveEmbedderSettings,
} from '../index';
import { estimateTokens } from '@objectstack/spec/shared';

function mockFetch(body: unknown, status = 200): typeof fetch {
  return vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  ) as unknown as typeof fetch;
}

describe('OpenAIEmbedder', () => {
  it('requires apiKey', () => {
    expect(() => new OpenAIEmbedder({ apiKey: '' })).toThrow(/apiKey required/);
  });

  it('exposes id and known dimensions for default model', () => {
    const e = new OpenAIEmbedder({ apiKey: 'k', fetch: mockFetch({ data: [] }) });
    expect(e.id).toBe('openai');
    expect(e.dimensions).toBe(1536);
  });

  it('reports the model it sends as IEmbedder.model, for the knowledge index fingerprint (ADR-0161 K8, item 7)', async () => {
    const fetchImpl = mockFetch({ data: [{ index: 0, embedding: [0.1, 0.2] }] });
    expect(new OpenAIEmbedder({ apiKey: 'k', fetch: fetchImpl }).model).toBe('text-embedding-3-small');
    const e = new OpenAIEmbedder({ apiKey: 'k', model: 'BAAI/bge-m3', fetch: fetchImpl });
    expect(e.model).toBe('BAAI/bge-m3');
    await e.embed(['x']);
    const sent = JSON.parse(String((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body));
    expect(sent.model).toBe(e.model);
  });

  it('looks up dimensions for known Chinese models', () => {
    const e = new OpenAIEmbedder({
      apiKey: 'k',
      model: 'text-embedding-v3',
      fetch: mockFetch({ data: [] }),
    });
    expect(e.dimensions).toBe(1024);
  });

  it('honours explicit dimensions override', () => {
    const e = new OpenAIEmbedder({
      apiKey: 'k',
      dimensions: 256,
      fetch: mockFetch({ data: [] }),
    });
    expect(e.dimensions).toBe(256);
  });

  it('returns [] for empty input without calling fetch', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const e = new OpenAIEmbedder({ apiKey: 'k', fetch: fetchImpl });
    const out = await e.embed([]);
    expect(out).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('POSTs to the configured baseUrl with bearer auth', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as unknown as typeof fetch;

    const e = new OpenAIEmbedder({
      apiKey: 'sk-test',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'BAAI/bge-m3',
      fetch: fetchImpl,
    });
    const out = await e.embed(['hello']);

    expect(out).toEqual([[0.1, 0.2]]);
    const call = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toBe('https://api.siliconflow.cn/v1/embeddings');
    const init = call[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-test');
    expect(JSON.parse(init.body as string)).toEqual({ model: 'BAAI/bge-m3', input: ['hello'] });
  });

  it('forwards dimensions in the request body when overridden', async () => {
    const fetchImpl = mockFetch({ data: [{ embedding: [1, 2] }] });
    const e = new OpenAIEmbedder({
      apiKey: 'k',
      dimensions: 512,
      fetch: fetchImpl,
    });
    await e.embed(['x']);
    const body = JSON.parse(
      (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body as string,
    );
    expect(body.dimensions).toBe(512);
  });

  it('throws a useful error on non-2xx', async () => {
    const fetchImpl = mockFetch({ error: 'bad key' }, 401);
    const e = new OpenAIEmbedder({ apiKey: 'k', fetch: fetchImpl });
    await expect(e.embed(['x'])).rejects.toThrow(/401/);
  });

  it('throws when response vector count mismatches input', async () => {
    const fetchImpl = mockFetch({ data: [{ embedding: [1] }] });
    const e = new OpenAIEmbedder({ apiKey: 'k', fetch: fetchImpl });
    await expect(e.embed(['a', 'b'])).rejects.toThrow(/expected 2 vectors/);
  });

  it('strips trailing slashes from baseUrl', async () => {
    const fetchImpl = mockFetch({ data: [{ embedding: [1] }] });
    const e = new OpenAIEmbedder({
      apiKey: 'k',
      baseUrl: 'https://x.example/v1///',
      fetch: fetchImpl,
    });
    await e.embed(['x']);
    expect(
      (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0],
    ).toBe('https://x.example/v1/embeddings');
  });

  it('merges extra headers', async () => {
    const fetchImpl = mockFetch({ data: [{ embedding: [1] }] });
    const e = new OpenAIEmbedder({
      apiKey: 'k',
      fetch: fetchImpl,
      headers: { 'x-trace-id': 't1' },
    });
    await e.embed(['x']);
    const headers = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0][1].headers as Record<string, string>;
    expect(headers['x-trace-id']).toBe('t1');
    expect(headers.authorization).toBe('Bearer k');
  });
});

describe('OpenAIEmbedder batching (per-request input cap)', () => {
  /** Answers each request with one vector per input: `[n]` for input `t<n>`. */
  function echoFetch(failOnCall?: number): ReturnType<typeof vi.fn> {
    let call = 0;
    return vi.fn(async (_url: string, init: RequestInit) => {
      call++;
      if (call === failOnCall) {
        return new Response('{"error":"too many inputs"}', { status: 400, statusText: 'Bad Request' });
      }
      const { input } = JSON.parse(init.body as string) as { input: string[] };
      return new Response(
        JSON.stringify({ data: input.map((t) => ({ embedding: [Number(t.slice(1))] })) }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
  }
  const inputs = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);
  const sentSizes = (f: ReturnType<typeof vi.fn>) =>
    f.mock.calls.map((c) => (JSON.parse((c[1] as RequestInit).body as string).input as string[]).length);

  it('splits input above the cap and preserves input order', async () => {
    const f = echoFetch();
    // text-embedding-v3 is documented at 10 inputs per request.
    const e = new OpenAIEmbedder({ apiKey: 'k', model: 'text-embedding-v3', fetch: f as unknown as typeof fetch });
    const out = await e.embed(inputs(25));
    expect(sentSizes(f)).toEqual([10, 10, 5]);
    expect(out).toEqual(Array.from({ length: 25 }, (_, i) => [i]));
  });

  it('sends exactly-cap input as one request', async () => {
    const f = echoFetch();
    const e = new OpenAIEmbedder({ apiKey: 'k', model: 'text-embedding-v3', fetch: f as unknown as typeof fetch });
    await e.embed(inputs(10));
    expect(sentSizes(f)).toEqual([10]);
  });

  it('sends cap + 1 inputs as two requests', async () => {
    const f = echoFetch();
    const e = new OpenAIEmbedder({ apiKey: 'k', model: 'text-embedding-v3', fetch: f as unknown as typeof fetch });
    const out = await e.embed(inputs(11));
    expect(sentSizes(f)).toEqual([10, 1]);
    expect(out[10]).toEqual([10]);
  });

  it('fails the call on a failing batch, naming its index, and sends no later batch', async () => {
    const f = echoFetch(2);
    const e = new OpenAIEmbedder({ apiKey: 'k', model: 'text-embedding-v3', fetch: f as unknown as typeof fetch });
    const err = await e.embed(inputs(25)).then(
      () => undefined,
      (x: unknown) => x as Error,
    );
    expect(err?.message).toContain('400 Bad Request: {"error":"too many inputs"}');
    expect(err?.message).toContain('batch index 1 of 3 (0-based), inputs 10..19');
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('honours an explicit maxBatchSize over the known-model cap', async () => {
    const f = echoFetch();
    const e = new OpenAIEmbedder({ apiKey: 'k', maxBatchSize: 3, fetch: f as unknown as typeof fetch });
    const out = await e.embed(inputs(7));
    expect(sentSizes(f)).toEqual([3, 3, 1]);
    expect(out).toEqual(Array.from({ length: 7 }, (_, i) => [i]));
  });

  it('documentedMaxBatchSize answers the cap the embedder batches by, and nothing for an unknown model', async () => {
    expect(documentedMaxBatchSize('text-embedding-v3')).toBe(10);
    expect(documentedMaxBatchSize('text-embedding-3-small')).toBe(2048);
    expect(documentedMaxBatchSize('my-gateway-model')).toBeUndefined();
    expect(documentedMaxBatchSize('constructor')).toBeUndefined();
    // The same table: with no maxBatchSize, the embedder batches at exactly that cap.
    const f = echoFetch();
    await new OpenAIEmbedder({ apiKey: 'k', model: 'text-embedding-v3', fetch: f as unknown as typeof fetch }).embed(inputs(12));
    expect(sentSizes(f)).toEqual([documentedMaxBatchSize('text-embedding-v3'), 2]);
  });

  it('an explicit maxBatchSize above the documented cap is still used as given', async () => {
    const f = echoFetch();
    const e = new OpenAIEmbedder({ apiKey: 'k', model: 'text-embedding-v3', maxBatchSize: 25, fetch: f as unknown as typeof fetch });
    await e.embed(inputs(30));
    expect(sentSizes(f)).toEqual([25, 5]);
  });

  it('refuses a maxBatchSize that is not a positive integer', () => {
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => new OpenAIEmbedder({ apiKey: 'k', maxBatchSize: bad })).toThrow(
        /maxBatchSize must be a positive integer/,
      );
    }
  });

  it('batches an unknown model at the conservative default and warns once per instance', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const f = echoFetch();
      const e = new OpenAIEmbedder({ apiKey: 'k', model: 'my-gateway-model', fetch: f as unknown as typeof fetch });
      await e.embed(inputs(12));
      await e.embed(inputs(12));
      expect(sentSizes(f)).toEqual([10, 2, 10, 2]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("'my-gateway-model'");

      // A known model, or an explicit override, stays silent.
      new OpenAIEmbedder({ apiKey: 'k', model: 'text-embedding-3-small', fetch: f as unknown as typeof fetch });
      new OpenAIEmbedder({
        apiKey: 'k',
        model: 'my-gateway-model',
        maxBatchSize: 50,
        maxInputTokens: 4096,
        fetch: f as unknown as typeof fetch,
      });
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('OpenAIEmbedder input limit (refused, not truncated)', () => {
  function okFetch(): ReturnType<typeof vi.fn> {
    return vi.fn(async (_url: string, init: RequestInit) => {
      const { input } = JSON.parse(init.body as string) as { input: string[] };
      return new Response(JSON.stringify({ data: input.map(() => ({ embedding: [1] })) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
  }
  /** `n` CJK characters: estimateTokens = ceil(n × 1.5 × 1.1). */
  const cjk = (n: number) => '数'.repeat(n);

  it('refuses an over-limit input before sending anything, naming input, model, estimate and limit', async () => {
    const f = okFetch();
    // BAAI/bge-large-zh-v1.5 is documented at 512 tokens per input.
    const e = new OpenAIEmbedder({ apiKey: 'k', model: 'BAAI/bge-large-zh-v1.5', fetch: f as unknown as typeof fetch });
    const over = cjk(311); // 311 × 1.5 × 1.1 = 513.15 → 514
    expect(estimateTokens(over)).toBe(514);
    const err = await e.embed(['short', over]).then(
      () => undefined,
      (x: unknown) => x as Error,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).toContain('input 1 (0-based)');
    expect(err?.message).toContain("'BAAI/bge-large-zh-v1.5'");
    expect(err?.message).toContain('estimated at 514 tokens');
    expect(err?.message).toContain('512-token input limit');
    // The refusal tells the caller what to do: split the text.
    expect(err?.message).toContain('Split the text below the limit');
    expect(f).not.toHaveBeenCalled();
  });

  it('sends an under-limit input unchanged', async () => {
    const f = okFetch();
    const e = new OpenAIEmbedder({ apiKey: 'k', model: 'BAAI/bge-large-zh-v1.5', fetch: f as unknown as typeof fetch });
    const atLimit = cjk(310); // 310 × 1.5 × 1.1 = 511.5 → 512, exactly the limit
    expect(estimateTokens(atLimit)).toBe(512);
    await e.embed([atLimit]);
    const sent = JSON.parse((f.mock.calls[0][1] as RequestInit).body as string) as { input: string[] };
    expect(sent.input).toEqual([atLimit]);
  });

  it('applies each known model its documented limit', async () => {
    const f = okFetch();
    const big = cjk(1300); // 1300 × 1.5 × 1.1 = 2145 → over 2048, under 3072 and 8192
    const v2 = new OpenAIEmbedder({ apiKey: 'k', model: 'text-embedding-v2', fetch: f as unknown as typeof fetch });
    await expect(v2.embed([big])).rejects.toThrow(/2048-token input limit/);
    const zhipu = new OpenAIEmbedder({ apiKey: 'k', model: 'embedding-3', fetch: f as unknown as typeof fetch });
    await zhipu.embed([big]);
    const openai = new OpenAIEmbedder({ apiKey: 'k', fetch: f as unknown as typeof fetch });
    await openai.embed([big]);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('honours an explicit maxInputTokens over the known-model limit', async () => {
    const f = okFetch();
    const e = new OpenAIEmbedder({ apiKey: 'k', maxInputTokens: 10, fetch: f as unknown as typeof fetch });
    await expect(e.embed([cjk(7)])).rejects.toThrow(/estimated at 12 tokens, over the 10-token input limit/);
    expect(f).not.toHaveBeenCalled();
  });

  it('reports its input limit as IEmbedder.maxInputTokens: the option, else the known-model table, else none', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(new OpenAIEmbedder({ apiKey: 'k' }).maxInputTokens).toBe(8192);
      expect(new OpenAIEmbedder({ apiKey: 'k', model: 'text-embedding-v2' }).maxInputTokens).toBe(2048);
      expect(new OpenAIEmbedder({ apiKey: 'k', model: 'BAAI/bge-large-zh-v1.5' }).maxInputTokens).toBe(512);
      expect(new OpenAIEmbedder({ apiKey: 'k', maxInputTokens: 10 }).maxInputTokens).toBe(10);
      expect(new OpenAIEmbedder({ apiKey: 'k', model: 'my-gateway-model', maxBatchSize: 5 }).maxInputTokens).toBeUndefined();
    } finally {
      warn.mockRestore();
    }
  });

  it('refuses a maxInputTokens that is not a positive integer', () => {
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => new OpenAIEmbedder({ apiKey: 'k', maxInputTokens: bad })).toThrow(
        /maxInputTokens must be a positive integer/,
      );
    }
  });

  it('applies every documented limit in the table, exactly', async () => {
    // Every row of KNOWN_MAX_INPUT_TOKENS: a text estimated at the limit is
    // sent, one estimated just over it is refused naming that limit.
    const TABLE: ReadonlyArray<readonly [model: string, limit: number]> = [
      ['text-embedding-3-small', 8192],
      ['text-embedding-3-large', 8192],
      ['text-embedding-ada-002', 8192],
      ['text-embedding-v3', 8192],
      ['text-embedding-v2', 2048],
      ['text-embedding-v1', 2048],
      ['embedding-3', 3072],
      ['embedding-2', 512],
      ['BAAI/bge-m3', 8192],
      ['BAAI/bge-large-zh-v1.5', 512],
      ['BAAI/bge-large-en-v1.5', 512],
    ];
    // `k` one-letter runs estimate ceil(k × 1.1): the largest k at or under the limit, then k + 1.
    const words = (k: number) => 'x '.repeat(k);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const [model, limit] of TABLE) {
        let k = Math.floor(limit / 1.1);
        while (estimateTokens(words(k + 1)) <= limit) k++;
        while (estimateTokens(words(k)) > limit) k--;
        const f = okFetch();
        const e = new OpenAIEmbedder({ apiKey: 'k', model, maxBatchSize: 1, fetch: f as unknown as typeof fetch });
        await e.embed([words(k)]);
        await expect(e.embed([words(k + 1)]), model).rejects.toThrow(`${limit}-token input limit of model '${model}'`);
        expect(f, model).toHaveBeenCalledTimes(1);
      }
    } finally {
      warn.mockRestore();
    }
  });

  it('names the table a model is missing from in its warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // embedding-2 has a documented input limit but no batch cap.
      new OpenAIEmbedder({ apiKey: 'k', model: 'embedding-2', fetch: okFetch() as unknown as typeof fetch });
      expect(warn).toHaveBeenCalledTimes(1);
      const msg = String(warn.mock.calls[0][0]);
      expect(msg).toContain('batch-size table');
      expect(msg).not.toContain('input-limit table');
      // An unknown model with neither option is named in both, in one warning.
      new OpenAIEmbedder({ apiKey: 'k', model: 'my-gateway-model', fetch: okFetch() as unknown as typeof fetch });
      expect(warn).toHaveBeenCalledTimes(2);
      const both = String(warn.mock.calls[1][0]);
      expect(both).toContain('batch-size table');
      expect(both).toContain('input-limit table');
    } finally {
      warn.mockRestore();
    }
  });

  it('sets no limit for an unknown model, with one warning per instance', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const f = okFetch();
      const e = new OpenAIEmbedder({
        apiKey: 'k',
        model: 'my-gateway-model',
        maxBatchSize: 50,
        fetch: f as unknown as typeof fetch,
      });
      const huge = cjk(20000);
      await e.embed([huge]);
      await e.embed([huge]);
      expect(f).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("'my-gateway-model'");
      expect(String(warn.mock.calls[0][0])).toContain('maxInputTokens');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('createOpenAIEmbedder presets', () => {
  it('maps preset names to baseUrl', () => {
    const e = createOpenAIEmbedder({
      preset: 'dashscope',
      apiKey: 'k',
      model: 'text-embedding-v3',
      fetch: mockFetch({ data: [] }),
    });
    expect(e.id).toBe('dashscope');
    expect(e.dimensions).toBe(1024);
  });

  it('exposes well-known preset URLs', () => {
    expect(OPENAI_COMPATIBLE_PRESETS.siliconflow).toContain('siliconflow.cn');
    expect(OPENAI_COMPATIBLE_PRESETS.zhipu).toContain('bigmodel.cn');
    expect(OPENAI_COMPATIBLE_PRESETS.ollama).toContain('localhost:11434');
  });

  it('explicit baseUrl wins over preset', async () => {
    const fetchImpl = mockFetch({ data: [{ embedding: [1] }] });
    const e = createOpenAIEmbedder({
      preset: 'openai',
      baseUrl: 'https://my-proxy.example/v1',
      apiKey: 'k',
      fetch: fetchImpl,
    });
    await e.embed(['x']);
    expect(
      (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0],
    ).toBe('https://my-proxy.example/v1/embeddings');
  });
});

describe('resolveEmbedderSettings — the ai.embedder_* settings to the embedder they describe', () => {
  it('no provider, or none, is disabled', () => {
    expect(resolveEmbedderSettings({})).toEqual({ kind: 'disabled' });
    expect(resolveEmbedderSettings({ embedder_provider: 'none', embedder_api_key: 'k' })).toEqual({ kind: 'disabled' });
  });

  it('the settings page completeness rule: a key unless ollama, a base URL for custom and azure', () => {
    expect(resolveEmbedderSettings({ embedder_provider: 'openai' })).toMatchObject({
      kind: 'invalid',
      key: 'embedder_api_key',
      problem: 'missing',
    });
    for (const provider of ['custom', 'azure']) {
      expect(resolveEmbedderSettings({ embedder_provider: provider, embedder_api_key: 'k' })).toMatchObject({
        kind: 'invalid',
        key: 'embedder_base_url',
        problem: 'missing',
      });
    }
  });

  it('number keys are positive integers, as numbers or decimal text; anything else is refused with its value', () => {
    const base = { embedder_provider: 'openai', embedder_api_key: 'k' };
    expect(resolveEmbedderSettings({ ...base, embedder_dimensions: '256', embedder_batch_size: 8 })).toMatchObject({
      kind: 'resolved',
      settings: { dimensions: 256, batchSize: 8 },
    });
    expect(resolveEmbedderSettings({ ...base, embedder_dimensions: '1.5' })).toEqual({
      kind: 'invalid',
      key: 'embedder_dimensions',
      problem: 'not_positive_integer',
      provider: 'openai',
      value: '1.5',
    });
    expect(resolveEmbedderSettings({ ...base, embedder_batch_size: 0 })).toMatchObject({
      key: 'embedder_batch_size',
      problem: 'not_positive_integer',
    });
  });

  it('a base URL only for custom and azure; a provider with neither preset nor base URL is refused', () => {
    expect(
      resolveEmbedderSettings({ embedder_provider: 'openai', embedder_api_key: 'k', embedder_base_url: 'https://gw.example/v1' }),
    ).toMatchObject({ kind: 'resolved', settings: { preset: 'openai', endpoint: OPENAI_COMPATIBLE_PRESETS.openai } });
    expect(
      resolveEmbedderSettings({ embedder_provider: 'custom', embedder_api_key: 'k', embedder_base_url: ' https://gw.example/v1 ' }),
    ).toEqual({ kind: 'resolved', settings: { provider: 'custom', endpoint: 'https://gw.example/v1', apiKey: 'k' } });
    expect(resolveEmbedderSettings({ embedder_provider: 'cohere', embedder_api_key: 'k' })).toEqual({
      kind: 'invalid',
      key: 'embedder_provider',
      problem: 'no_endpoint',
      provider: 'cohere',
    });
  });

  it("only a saved batch size is a cap, held to the model's documented cap", () => {
    const base = { embedder_provider: 'dashscope', embedder_api_key: 'k', embedder_model: 'text-embedding-v3' };
    expect(resolveEmbedderSettings(base)).toMatchObject({ kind: 'resolved', settings: { model: 'text-embedding-v3' } });
    expect(resolveEmbedderSettings(base)).not.toHaveProperty('settings.batchSize');
    expect(resolveEmbedderSettings({ ...base, embedder_batch_size: 64 })).toMatchObject({
      settings: { batchSize: 10, savedBatchSize: 64 },
    });
    expect(resolveEmbedderSettings({ ...base, embedder_batch_size: 4 })).toMatchObject({ settings: { batchSize: 4 } });
    expect(resolveEmbedderSettings({ ...base, embedder_batch_size: 4 })).not.toHaveProperty('settings.savedBatchSize');
  });

  it('Ollama with no key gets the stand-in key', () => {
    expect(resolveEmbedderSettings({ embedder_provider: 'ollama', embedder_model: 'bge-m3' })).toEqual({
      kind: 'resolved',
      settings: {
        provider: 'ollama',
        preset: 'ollama',
        endpoint: OPENAI_COMPATIBLE_PRESETS.ollama,
        apiKey: OLLAMA_STAND_IN_API_KEY,
        model: 'bge-m3',
      },
    });
  });

  it('the builder builds what was resolved: endpoint, id, model, width and batch cap', async () => {
    const resolution = resolveEmbedderSettings({
      embedder_provider: 'dashscope',
      embedder_api_key: 'k',
      embedder_model: 'text-embedding-v3',
      embedder_dimensions: '4',
      embedder_batch_size: 64,
    });
    if (resolution.kind !== 'resolved') throw new Error(`expected resolved, got ${resolution.kind}`);
    const calls: Array<{ url: string; inputs: number }> = [];
    const fetchImpl = vi.fn(async (url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { input: string[] };
      calls.push({ url, inputs: body.input.length });
      return new Response(JSON.stringify({ data: body.input.map(() => ({ embedding: [1, 0, 0, 0] })) }), { status: 200 });
    }) as unknown as typeof fetch;
    const embedder = createEmbedderFromSettings(resolution.settings, { fetch: fetchImpl });
    expect([embedder.id, embedder.model, embedder.dimensions]).toEqual(['dashscope', 'text-embedding-v3', 4]);
    await embedder.embed(Array.from({ length: 12 }, (_, i) => `t${i}`));
    expect(calls).toEqual([
      { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings', inputs: 10 },
      { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings', inputs: 2 },
    ]);
    expect(embedderSettingsHost(resolution.settings)).toBe('dashscope.aliyuncs.com');
  });
});
