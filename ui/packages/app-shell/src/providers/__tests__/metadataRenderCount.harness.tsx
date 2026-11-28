// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37903 — the render-count harness for metadata readers.
 *
 * A reader family's pin mounts its readers under a real `MetadataProvider`
 * whose adapter serves a fixed set of lists, then counts how many times each
 * reader rendered across a store change: a type landing, a type refetched with
 * a changed list, the app bundle landing. A reader that subscribes by
 * selector renders once per change of what it reads; a `useMetadata()` reader
 * renders once per store change, whatever it reads. Each counted reader is
 * wrapped in `memo`, so a count measures the store's wake-ups and not its
 * parent's renders.
 *
 * Usage:
 *
 * ```tsx
 * const served = servedLists({ object: [...], dashboard: [...] });
 * const counts = renderCounts();
 * const Dashboards = counted(counts, 'dashboards', () => useMetadataTypeItems('dashboard').length);
 * const m = mountReaders(served, <Dashboards />);
 * await m.settled();
 * const before = counts.of('dashboards');
 * await m.land('object');
 * expect(counts.of('dashboards')).toBe(before);
 * ```
 */

import { act, render } from '@testing-library/react';
import { memo, type ReactNode } from 'react';
import { useMetadata, type MetadataContextValue } from '@object-ui/react';
import { MetadataProvider } from '../MetadataProvider';

type Doc = Record<string, unknown> & { name: string };

/** The lists the adapter serves, by type; mutable, so a refetch can change one. */
export type ServedLists = Record<string, Doc[]>;

/** A copy of `lists` the test may mutate between reads. */
export function servedLists(lists: ServedLists): ServedLists {
  return structuredClone(lists);
}

/** The app bundle the adapter answers `peekAppBundle` with, as the real adapter does. */
export interface FakeBundle {
  state:
    | { status: 'none' }
    | { status: 'pending'; settled: Promise<unknown> }
    | { status: 'ready'; items: Map<string, Map<string, { item: unknown; envelope: Record<string, unknown> }>> };
  /** The app is entered: its bundle is on the wire. */
  enter(): void;
  /** The bundle lands holding `docs`, by type. */
  land(docs: ServedLists): Promise<void>;
}

export function fakeBundle(): FakeBundle {
  let resolve: () => void = () => {};
  const bundle: FakeBundle = {
    state: { status: 'none' },
    enter() {
      if (bundle.state.status !== 'none') return;
      bundle.state = { status: 'pending', settled: new Promise<void>((r) => { resolve = r; }) };
    },
    async land(docs) {
      const items = new Map<string, Map<string, { item: unknown; envelope: Record<string, unknown> }>>();
      for (const [type, list] of Object.entries(docs)) {
        const byName = new Map<string, { item: unknown; envelope: Record<string, unknown> }>();
        for (const doc of list) byName.set(doc.name, { item: structuredClone(doc), envelope: { type, name: doc.name, item: doc } });
        items.set(type, byName);
      }
      bundle.state = { status: 'ready', items };
      resolve();
      await Promise.resolve();
    },
  };
  return bundle;
}

/** An adapter that serves `served` as the network does: a new array per fetch. */
export function servedAdapter(served: ServedLists, bundle?: FakeBundle) {
  return {
    clearCache: () => {},
    invalidateCache: () => {},
    ...(bundle ? { peekAppBundle: () => bundle.state } : {}),
    getObjectSchema(name: string) {
      const item = (served.object ?? []).find((o) => o.name === name);
      return item ? Promise.resolve(structuredClone(item)) : Promise.reject(Object.assign(new Error('not found'), { httpStatus: 404 }));
    },
    getClient: () => ({
      meta: {
        getItems: (type: string) => Promise.resolve({ type, items: structuredClone(served[type] ?? []) }),
        getItem: () => Promise.resolve({ item: null }),
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

/** Render counts by reader name. */
export interface RenderCounts {
  of(name: string): number;
  bump(name: string): void;
}

export function renderCounts(): RenderCounts {
  const counts = new Map<string, number>();
  return {
    of: (name) => counts.get(name) ?? 0,
    bump: (name) => counts.set(name, (counts.get(name) ?? 0) + 1),
  };
}

/**
 * A memoised reader named `name` that renders `read()`'s answer and counts
 * its renders. `read` is called as a hook, so it may call the metadata hooks.
 */
export function counted(counts: RenderCounts, name: string, read: () => unknown) {
  const Reader = memo(function CountedReader() {
    counts.bump(name);
    const answer = read();
    return <span data-reader={name}>{typeof answer === 'string' || typeof answer === 'number' ? answer : JSON.stringify(answer ?? null)}</span>;
  });
  Reader.displayName = `Counted(${name})`;
  return Reader;
}

/** Let every queued fetch, microtask bump and commit run. */
export async function drain(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

export interface MountedReaders {
  /** The provider's value, as a `useMetadata()` reader last read it. */
  ctx(): MetadataContextValue;
  /** Load `type`'s list (a lazy type's first read) and let the commit run. */
  land(type: string): Promise<void>;
  /** Refetch `type`'s list from `served` (change it first) and let the commit run. */
  refetch(type: string): Promise<void>;
  /** Let boot settle: the eager types and every fetch their readers kicked. */
  settled(): Promise<void>;
}

/** Mount `readers` under a real provider over `served`, with a context probe beside them. */
export function mountReaders(served: ServedLists, readers: ReactNode, bundle?: FakeBundle): MountedReaders {
  let latest: MetadataContextValue | null = null;
  function Probe() {
    latest = useMetadata();
    return null;
  }
  render(
    <MetadataProvider adapter={servedAdapter(served, bundle)}>
      <Probe />
      {readers}
    </MetadataProvider>,
  );
  const ctx = () => {
    if (!latest) throw new Error('the provider has not rendered');
    return latest;
  };
  return {
    ctx,
    async land(type) {
      await act(async () => {
        await ctx().ensureType(type);
      });
      await drain();
    },
    async refetch(type) {
      await act(async () => {
        await ctx().refresh(type);
      });
      await drain();
    },
    settled: drain,
  };
}
