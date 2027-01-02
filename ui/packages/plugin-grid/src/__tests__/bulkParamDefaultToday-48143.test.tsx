/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The dialog of a selection opens a date param on today, the organization's day (objectstack#48143). */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { registerAllFields } from '@object-ui/fields';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import type { BulkActionDef } from '@object-ui/types';

import { BulkActionDialog } from '../components/BulkActionDialog';

registerAllFields();

const DEF: BulkActionDef = {
  name: 'mark_paid', label: 'Mark paid', operation: 'custom', execution: 'aggregate', confirmLabel: 'GO',
  actionDef: { name: 'mark_paid', label: 'Mark paid', type: 'script' },
  params: [
    { name: 'paid_on', label: 'Paid on', type: 'date', required: true, default: { dialect: 'cel', source: 'today()' } },
    { name: 'note', label: 'Note', type: 'text', default: 'none' },
  ],
} as never;

beforeAll(() => {
  Element.prototype.scrollIntoView ??= vi.fn() as any;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T23:30:00.000Z') });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function open(zone: string | undefined) {
  const runAggregate = vi.fn(async () => ({}));
  const ui = (timezone: string | undefined, isOpen = true) => (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ timezone, organizationTimezone: timezone }}>
        <BulkActionDialog
          def={DEF}
          rows={[{ id: 'r1', name: 'INV-1' }, { id: 'r2', name: 'INV-2' }]}
          resource="invoice"
          dataSource={{ update: vi.fn(), delete: vi.fn() } as any}
          runAggregate={runAggregate as any}
          open={isOpen}
          onClose={() => {}}
        />
      </LocalizationProvider>
    </I18nProvider>
  );
  const { rerender } = render(ui(zone));
  return { runAggregate, show: (timezone: string | undefined, isOpen?: boolean) => rerender(ui(timezone, isOpen)) };
}

const noteBox = async () => (await screen.findByDisplayValue('none')) as HTMLInputElement;

/** Runs the dialog to the end and gives the params the one call carried. */
async function sent(runAggregate: ReturnType<typeof open>['runAggregate']) {
  fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
  fireEvent.click(await screen.findByRole('button', { name: 'GO' }));
  await waitFor(() => expect(runAggregate).toHaveBeenCalledTimes(1));
  return (runAggregate.mock.calls[0] as unknown[]).find((a) => a && typeof a === 'object' && 'note' in a);
}

describe('BulkActionDialog: a date param whose default is today()', () => {
  it.each([['Asia/Shanghai', '2026-12-25'], ['America/New_York', '2026-12-24']])(
    'sends the day in %s',
    async (zone, day) => {
      const { runAggregate } = open(zone);
      await noteBox();
      expect(await sent(runAggregate)).toMatchObject({ paid_on: day, note: 'none' });
    },
  );

  it('works the day out again at each opening', async () => {
    const { runAggregate, show } = open('UTC');
    await noteBox();
    show('UTC', false);
    vi.setSystemTime(new Date('2026-12-26T08:00:00.000Z'));
    show('UTC', true);
    await noteBox();
    expect(await sent(runAggregate)).toMatchObject({ paid_on: '2026-12-26' });
  });

  it('a zone served after the dialog opened fills the day and keeps what was typed', async () => {
    const { runAggregate, show } = open(undefined);
    fireEvent.change(await noteBox(), { target: { value: 'wire' } });
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    show('Asia/Shanghai');
    expect(await sent(runAggregate)).toMatchObject({ paid_on: '2026-12-25', note: 'wire' });
  });
});
