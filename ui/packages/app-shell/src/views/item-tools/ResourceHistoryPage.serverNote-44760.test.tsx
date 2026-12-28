// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44760 — a note the server wrote itself reads in the reader's
 * language, rows already stored included; a person's own note is untouched.
 *
 * Real: `HistoryPanel`. Stubbed: the metadata client's `history` read.
 */

// Reached on demand by the module under test: the first load is paid here, at
// collection, never inside a case's clock (`pnpm check:test-source-alias`).
import '@objectstack/spec/kernel';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { HistoryPanel } from './ResourceHistoryPage';

await loadStudioCatalogue('zh');
afterEach(cleanup);

const panel = (events: unknown[], locale?: string) => (
  <HistoryPanel type="flow" name="follow_up" client={{ history: async () => ({ events }) } as never} locale={locale} />
);

/** The note each `[op, stored message]` row shows, `null` for none. */
async function shownNotes(stored: Array<[op: string, message: string]>, locale: string): Promise<Array<string | null>> {
  render(panel(stored.map(([op, message], i) => ({ seq: stored.length - i, version: stored.length - i, op, actor: null, message })), locale));
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(stored.length));
  const notes = screen.getAllByRole('listitem').map((row) => within(row).queryByTestId('history-event-note')?.textContent ?? null);
  cleanup();
  return notes;
}

const HEX = 'a1'.repeat(32);

describe('HistoryPanel reads the server’s own notes in the reader’s language', () => {
  it('a publish with no note shows none: the badge says it', async () => {
    const stored: Array<[string, string]> = [
      ['publish', 'publish draft'],
      ['publish', `publish draft (hash hmac-sha256:${HEX})`],
      ['publish', `publish draft (hash sha256:${HEX})`],
      ['publish', 'publish draft (hash (withheld))'],
    ];
    expect(await shownNotes(stored, 'zh-CN')).toEqual([null, null, null, null]);
    expect(await shownNotes(stored, 'en-US')).toEqual([null, null, null, null]);
  });

  it('a rollback names the version, a package publish and an undone publish say so', async () => {
    const stored: Array<[string, string]> = [
      ['revert', 'revert to version 7'],
      ['revert', 'Rolled back to version 12'],
      ['publish', "publish app package 'com.acme.crm'"],
      ['revert', 'revert commit cmt_01HX'],
    ];
    expect(await shownNotes(stored, 'zh-CN')).toEqual(['回滚到版本 7', '回滚到版本 12', '随整个软件包一起发布', '撤销了之前的一次发布']);
    expect(await shownNotes(stored, 'en-US')).toEqual([
      'Rolled back to version 7', 'Rolled back to version 12', 'Published together with the whole package', 'Undid an earlier publish',
    ]);
  });

  it('a person’s own note stays as written, one that starts like the server’s included', async () => {
    const own: Array<[string, string]> = [
      ['publish', 'publish draft for the audit'],
      ['revert', 'revert to version 7, the new form confused people'],
      ['publish', 'Split the queue by priority'],
      ['update', 'publish draft'],
    ];
    const asWritten = own.map(([, message]) => message);
    expect(await shownNotes(own, 'zh-CN')).toEqual(asWritten);
    expect(await shownNotes(own, 'en-US')).toEqual(asWritten);
  });

  it('the server’s words on an operation it does not write them on are a person’s', async () => {
    const own: Array<[string, string]> = [
      ['publish', 'revert to version 7'],
      ['publish', 'Rolled back to version 12'],
      ['publish', 'revert commit cmt_01HX'],
      ['revert', "publish app package 'com.acme.crm'"],
    ];
    const asWritten = own.map(([, message]) => message);
    expect(await shownNotes(own, 'zh-CN')).toEqual(asWritten);
    expect(await shownNotes(own, 'en-US')).toEqual(asWritten);
  });

  it('a host that names no locale gets the session’s language, badge and note', async () => {
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        {panel([{ seq: 1, version: 8, op: 'revert', actor: null, message: 'revert to version 7' }])}
      </I18nProvider>,
    );
    expect(await screen.findByText('回滚到版本 7')).toBeInTheDocument();
    expect(screen.getByText('回滚')).toBeInTheDocument();
  });
});
