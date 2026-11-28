// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37903 — the selector hooks over a `MetadataStore`, without the
 * app-shell provider: a hand-written store, a hand-rolled `MetadataCtx` value,
 * and no provider at all. The provider's own store is pinned in app-shell
 * (`MetadataProvider.selectorStore-37903.test.tsx`).
 *
 *   - Under a store, a reader subscribes with the types its hook reads (none
 *     for `useMetadataSelector`, which compares its selection on every commit)
 *     and re-renders only when its selection changes.
 *   - Under a hand-rolled `MetadataCtx` value (no store), it reads that value
 *     and re-renders with it, as a `useMetadata()` reader does.
 *   - With no provider, it reads the no-provider fallback.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { memo, useState, type ReactNode } from 'react';
import {
  MetadataCtx,
  MetadataStoreCtx,
  useMetadataSelector,
  useMetadataTypeItems,
  useMetadataTypeStatus,
  type MetadataContextValue,
  type MetadataStore,
} from '../AppShellContext';

afterEach(cleanup);

function valueWith(lists: Record<string, any[]>): MetadataContextValue {
  return {
    apps: lists.app ?? [],
    objects: lists.object ?? [],
    dashboards: lists.dashboard ?? [],
    reports: [],
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: (type: string) => lists[type] ?? [],
    getTypeStatus: (type: string) => (lists[type] ? 'ready' : 'idle'),
  };
}

/** A store a test drives by hand: `commit(next, types)` is one provider commit. */
function handStore(initial: MetadataContextValue) {
  let value = initial;
  const subscriptions: Array<{ listener: () => void; types: readonly string[] | undefined }> = [];
  const store: MetadataStore = {
    getValue: () => value,
    subscribe(listener, types) {
      const entry = { listener, types };
      subscriptions.push(entry);
      return () => {
        subscriptions.splice(subscriptions.indexOf(entry), 1);
      };
    },
    getRevision: () => 0,
  };
  return {
    store,
    subscriptions,
    commit(next: MetadataContextValue, types?: readonly string[]) {
      value = next;
      act(() => {
        for (const s of [...subscriptions]) {
          if (!types || !s.types || s.types.some((t) => types.includes(t))) s.listener();
        }
      });
    },
  };
}

describe('selector hooks under a MetadataStore (objectstack#37903)', () => {
  it('each hook subscribes with the types it reads', () => {
    const hand = handStore(valueWith({ dashboard: [] }));
    function Readers() {
      useMetadataSelector((m) => m.apps.length);
      useMetadataTypeItems('dashboard');
      useMetadataTypeStatus('object');
      useMetadataTypeStatus('page');
      return null;
    }
    render(
      <MetadataStoreCtx.Provider value={hand.store}>
        <Readers />
      </MetadataStoreCtx.Provider>,
    );
    expect(hand.subscriptions.map((s) => s.types?.join('+') ?? 'every commit').sort()).toEqual(
      ['dashboard', 'every commit', 'object+view', 'page'].sort(),
    );
  });

  it('re-renders when its selection changes and keeps its render when it does not', () => {
    const hand = handStore(valueWith({ dashboard: [{ name: 'a' }] }));
    let renders = 0;
    const Reader = memo(function Reader() {
      renders += 1;
      return <i>{useMetadataSelector((m) => m.dashboards.length)}</i>;
    });
    render(
      <MetadataStoreCtx.Provider value={hand.store}>
        <Reader />
      </MetadataStoreCtx.Provider>,
    );
    expect(renders).toBe(1);
    // Another type changed: same selection.
    hand.commit(valueWith({ dashboard: [{ name: 'a' }], object: [{ name: 'o' }] }));
    expect(renders).toBe(1);
    hand.commit(valueWith({ dashboard: [{ name: 'a' }, { name: 'b' }] }));
    expect(renders).toBe(2);
  });

  it('a per-type reader is not woken by a commit of another type, and is by its own', () => {
    const dashboards = [{ name: 'a' }];
    const hand = handStore(valueWith({ dashboard: dashboards }));
    let renders = 0;
    const Reader = memo(function Reader() {
      renders += 1;
      return <i>{useMetadataTypeItems('dashboard').length}</i>;
    });
    render(
      <MetadataStoreCtx.Provider value={hand.store}>
        <Reader />
      </MetadataStoreCtx.Provider>,
    );
    hand.commit(valueWith({ dashboard: dashboards, object: [{ name: 'o' }] }), ['object']);
    expect(renders).toBe(1);
    hand.commit(valueWith({ dashboard: [...dashboards, { name: 'b' }] }), ['dashboard']);
    expect(renders).toBe(2);
  });
});

describe('selector hooks without a store (objectstack#37903)', () => {
  it('read a hand-rolled MetadataCtx value and re-render with it', () => {
    let setValue: (v: MetadataContextValue) => void = () => {};
    function Host({ children }: { children: ReactNode }) {
      const [value, set] = useState(() => valueWith({ dashboard: [{ name: 'a' }] }));
      setValue = set;
      return <MetadataCtx.Provider value={value}>{children}</MetadataCtx.Provider>;
    }
    function Reader() {
      return <i data-testid="n">{useMetadataTypeItems('dashboard').length}</i>;
    }
    const { getByTestId } = render(
      <Host>
        <Reader />
      </Host>,
    );
    expect(getByTestId('n').textContent).toBe('1');
    act(() => setValue(valueWith({ dashboard: [{ name: 'a' }, { name: 'b' }] })));
    expect(getByTestId('n').textContent).toBe('2');
  });

  it('read the no-provider fallback outside any provider', () => {
    function Reader() {
      const items = useMetadataTypeItems('dashboard');
      const status = useMetadataTypeStatus('dashboard');
      const loading = useMetadataSelector((m) => m.loading);
      return <i data-testid="r">{`${items.length}/${status}/${String(loading)}`}</i>;
    }
    const { getByTestId } = render(<Reader />);
    expect(getByTestId('r').textContent).toBe('0/ready/false');
  });
});
