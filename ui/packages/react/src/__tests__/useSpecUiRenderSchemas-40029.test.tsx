/**
 * objectstack#40029 (ruling 7768968688) — the `@objectstack/spec/ui` schemas a
 * first render parses with are loaded with `import()` and read through a hook
 * that suspends until they have loaded.
 *
 * Each test reads a fresh copy of the module (`vi.resetModules()`), whose load
 * has not started: the DOM setup starts the shared copy's load before every
 * file, as the console does at boot, so the shared copy never suspends.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Suspense } from 'react';
import { act, render, screen } from '@testing-library/react';
// Transformed at collection, not inside a clocked test: each test below then
// only re-evaluates them on a fresh registry.
import '@objectstack/spec/ui';
import '../specUiRenderSchemas';

type LoaderModule = typeof import('../useSpecUiRenderSchemas');

/**
 * A fresh loader, and the `@objectstack/spec/ui` module of the same fresh
 * registry: the one its schemas must be, by reference.
 */
async function freshLoader(): Promise<LoaderModule & { specUi: typeof import('@objectstack/spec/ui') }> {
  vi.resetModules();
  const loader = await import('../useSpecUiRenderSchemas');
  const specUi = await import('@objectstack/spec/ui');
  return { ...loader, specUi };
}

describe('useSpecUiRenderSchemas (#40029)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('serves the spec\'s own schemas, by reference', async () => {
    const loader = await freshLoader();
    const { specUi } = loader;
    expect(loader.loadedSpecUiRenderSchemas()).toBeUndefined();
    const schemas = await loader.loadSpecUiRenderSchemas();
    expect(schemas.ElementApiDataSourceSchema).toBe(specUi.ElementApiDataSourceSchema);
    expect(schemas.AiChatNavParamsSchema).toBe(specUi.AiChatNavParamsSchema);
    expect(schemas.ListViewSchema).toBe(specUi.ListViewSchema);
    expect(schemas.GroupingConfigSchema).toBe(specUi.GroupingConfigSchema);
    expect(schemas.ViewFilterRuleSchema).toBe(specUi.ViewFilterRuleSchema);
    expect(loader.loadedSpecUiRenderSchemas()).toBe(schemas);
    // One load: a later call answers the same promise.
    expect(loader.loadSpecUiRenderSchemas()).toBe(loader.loadSpecUiRenderSchemas());
  });

  it('suspends a render until the schemas have loaded, then judges with them', async () => {
    const loader = await freshLoader();
    const fallbacks: string[] = [];
    function Fallback() {
      fallbacks.push('loading');
      return <p>loading</p>;
    }
    function Judge() {
      const schemas = loader.useSpecUiRenderSchemas();
      const verdict = schemas.ElementApiDataSourceSchema.safeParse({
        provider: 'api',
        read: { url: 'https://evil.example/x' },
      });
      return <p>{verdict.success ? 'accepted' : 'refused'}</p>;
    }
    // `act` holds until the load React suspended on has landed.
    await act(async () => {
      render(
        <Suspense fallback={<Fallback />}>
          <Judge />
        </Suspense>,
      );
    });
    // The fallback was drawn while the load was out …
    expect(fallbacks.length).toBeGreaterThan(0);
    // … and the spec refuses an absolute url: the judgement is the schema's own.
    expect(screen.getByText('refused')).toBeTruthy();
    expect(screen.queryByText('loading')).toBeNull();
  });

  it('does not suspend once the schemas have loaded', async () => {
    const loader = await freshLoader();
    await loader.loadSpecUiRenderSchemas();
    function Reader() {
      const schemas = loader.useSpecUiRenderSchemas();
      return <p>{typeof schemas.ListViewSchema.safeParse}</p>;
    }
    render(
      <Suspense fallback={<p>loading</p>}>
        <Reader />
      </Suspense>,
    );
    expect(screen.getByText('function')).toBeTruthy();
    expect(screen.queryByText('loading')).toBeNull();
  });

  it('a render that does not need them never waits, and starts no load', async () => {
    const loader = await freshLoader();
    function Maybe({ needed }: { needed: boolean }) {
      const schemas = loader.useSpecUiRenderSchemasWhen(needed);
      return <p>{schemas ? 'judged' : 'nothing to judge'}</p>;
    }
    render(
      <Suspense fallback={<p>loading</p>}>
        <Maybe needed={false} />
      </Suspense>,
    );
    expect(screen.getByText('nothing to judge')).toBeTruthy();
    expect(loader.loadedSpecUiRenderSchemas()).toBeUndefined();
  });

  it('a failed load is forgotten, so the next read asks again', async () => {
    const loader = await freshLoader();
    vi.doMock('../specUiRenderSchemas', () => {
      throw new Error('chunk failed');
    });
    await expect(loader.loadSpecUiRenderSchemas()).rejects.toThrow();
    vi.doUnmock('../specUiRenderSchemas');
    const schemas = await loader.loadSpecUiRenderSchemas();
    expect(schemas.ElementApiDataSourceSchema).toBe(loader.specUi.ElementApiDataSourceSchema);
  });
});
