// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An edit of a published item reads as an edit (objectstack#43648). Each edit
 * starts a new draft row, and the log recorded a new row as `create`, so an
 * item edited five times was "created" five times. The panel shows a `create`
 * as an update when the event before it left the item in place.
 */

// Loaded here, not inside a timed case: the source reaches it by a dynamic import.
import '@objectstack/spec/kernel';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { HistoryPanel } from './ResourceHistoryPage';

afterEach(cleanup);

/** The operation badges, oldest event first, for a log of these recorded operations. */
async function shownOps(ops: string[], locale = 'en-US'): Promise<string[]> {
  const events = ops.map((op, i) => ({ seq: i + 1, version: i + 1, op, actor: null }));
  render(<HistoryPanel type="email_template" name="welcome" client={{ history: async () => ({ events }) } as never} locale={locale} />);
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(ops.length));
  return screen
    .getAllByRole('listitem')
    .map((row, i) => within(row).getByText(`v${ops.length - i}`).nextElementSibling?.textContent ?? '')
    .reverse();
}

describe('HistoryPanel operation badge', () => {
  it('created once, then edited: only the first event is a creation', async () => {
    expect(await shownOps(['create', 'publish', 'create', 'publish', 'create'])).toEqual([
      'create', 'publish', 'update', 'publish', 'update',
    ]);
  });

  it('says so in Chinese', async () => {
    expect(await shownOps(['create', 'publish', 'create'], 'zh-CN')).toEqual(['创建', '发布', '更新']);
  });

  it('an item made again after its deletion is created again', async () => {
    expect(await shownOps(['create', 'delete', 'create', 'tombstone', 'create'])).toEqual([
      'create', 'delete', 'create', 'tombstone', 'create',
    ]);
  });
});
