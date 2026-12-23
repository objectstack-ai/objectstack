/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The rows a list is returned to are the signed-in person's (objectstack#43826).
 * Another tab of the same browser can end that session or start another one
 * while this tab stays mounted, so the provider drops the held rows then.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { TokenStorage } from '@object-ui/auth';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { AdapterProvider } from './AdapterProvider';

const ask = { resource: 'contact', request: { $top: 50 }, scope: 'the first person' };

function heldAdapter(): ObjectStackAdapter {
  const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost' });
  adapter.heldListReads.follow(() => {});
  const mark = adapter.heldListReads.mark();
  adapter.heldListReads.hold(ask, { rows: [{ id: '1' }], total: 1, asked: 50, full: false, mark });
  return adapter;
}

/** What this tab sees once another tab has written the browser's storage. */
function anotherTab(write: () => void) {
  write();
  window.dispatchEvent(new StorageEvent('storage', { key: 'any' }));
}

describe('held list rows and a session changed in another tab', () => {
  beforeEach(() => TokenStorage.set('token of the first person'));
  afterEach(() => {
    cleanup();
    TokenStorage.clear();
  });

  it('are dropped when somebody else signs in there', () => {
    const adapter = heldAdapter();
    render(<AdapterProvider adapter={adapter}>page</AdapterProvider>);
    expect(adapter.heldListReads.take(ask)?.rows).toHaveLength(1);
    anotherTab(() => TokenStorage.set('token of the second person'));
    expect(adapter.heldListReads.take(ask)).toBeUndefined();
  });

  it('are dropped when the first person signs out there', () => {
    const adapter = heldAdapter();
    render(<AdapterProvider adapter={adapter}>page</AdapterProvider>);
    anotherTab(() => TokenStorage.clear());
    expect(adapter.heldListReads.take(ask)).toBeUndefined();
  });

  it('stay when another tab stores anything else', () => {
    const adapter = heldAdapter();
    render(<AdapterProvider adapter={adapter}>page</AdapterProvider>);
    anotherTab(() => localStorage.setItem('another-key', 'x'));
    expect(adapter.heldListReads.take(ask)?.rows).toHaveLength(1);
    localStorage.removeItem('another-key');
  });
});
