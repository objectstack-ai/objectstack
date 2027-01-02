/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** A date param opens on today, the organization's day (objectstack#48143). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { LocalizationProvider } from '@object-ui/i18n';
import type { ActionParamDef } from '@object-ui/core';
import { ActionParamDialog } from './ActionParamDialog';
import { ActionPreview } from './metadata-admin/previews/ActionPreview';

const TODAY = { dialect: 'cel', source: 'today()' };
const PARAMS: ActionParamDef[] = [
  { name: 'paid_on', label: 'Paid on', type: 'date', defaultValue: TODAY },
  { name: 'note', label: 'Note', type: 'text', defaultValue: 'none' },
];

function open(zone: string | undefined, params = PARAMS) {
  const resolve = vi.fn();
  const ui = (timezone: string | undefined, isOpen = true) => (
    <LocalizationProvider value={{ timezone, organizationTimezone: timezone }}>
      <ActionParamDialog state={{ open: isOpen, params, title: 'Mark paid', resolve }} onOpenChange={() => {}} />
    </LocalizationProvider>
  );
  const { rerender } = render(ui(zone));
  return { resolve, show: (timezone: string | undefined, isOpen?: boolean) => rerender(ui(timezone, isOpen)) };
}

const confirm = () => fireEvent.click(screen.getByText('actionDialog.confirm').closest('button')!);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T23:30:00.000Z') });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ActionParamDialog: a date param whose default is today()', () => {
  it.each([['Asia/Shanghai', '2026-12-25'], ['America/New_York', '2026-12-24']])(
    'submits the day in %s',
    async (zone, day) => {
      const { resolve } = open(zone);
      await screen.findByLabelText('Note');
      confirm();
      await waitFor(() => expect(resolve).toHaveBeenCalledWith({ paid_on: day, note: 'none' }));
    },
  );

  it('works the day out again at each opening', async () => {
    const { resolve, show } = open('UTC');
    await screen.findByLabelText('Note');
    show('UTC', false);
    vi.setSystemTime(new Date('2026-12-26T08:00:00.000Z'));
    show('UTC', true);
    await screen.findByLabelText('Note');
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ paid_on: '2026-12-26', note: 'none' }));
  });

  it("a zone served after the dialog opened fills the day and keeps what was typed", async () => {
    const { resolve, show } = open(undefined);
    fireEvent.change(await screen.findByLabelText('Note'), { target: { value: 'wire' } });
    show('Asia/Shanghai');
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ paid_on: '2026-12-25', note: 'wire' }));
  });

  it("sends a carried-over row value as the row holds it", async () => {
    const { resolve } = open('UTC', [
      { name: 'rule', label: 'Rule', type: 'text', defaultFromRow: true, carryOver: true, defaultValue: TODAY } as ActionParamDef,
      PARAMS[1],
    ]);
    await screen.findByLabelText('Note');
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ rule: TODAY, note: 'none' }));
  });
});

describe("Studio's preview of the action", () => {
  it('shows the expression, which stands for a day no preview can know', () => {
    render(<ActionPreview type="action" name="a" draft={{ name: 'a', label: 'A', type: 'script', target: 'x', params: PARAMS }} locale="en-US" />);
    expect(screen.getByDisplayValue('today()')).toBeTruthy();
  });
});
