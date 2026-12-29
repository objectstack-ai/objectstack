/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An inline save the starting environment did not execute (objectstack#43218):
 * the draft stays, the bar says the save was not submitted, and nothing is sent
 * again by itself. Not said once a write of the save has landed.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import * as React from 'react';
import { I18nProvider } from '@object-ui/i18n';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
import { InlineEditSaveBar } from '../InlineEditSaveBar';

const NOT_SUBMITTED = 'so this save was not submitted';

const declared = () =>
  Object.assign(new Error('The environment is starting.'), { httpStatus: 503, retryable: true, retryAfterSeconds: 15 });

function Harness() {
  const inline = useInlineEdit()!;
  return (
    <>
      <button onClick={() => inline.enter('amount')}>edit-enter</button>
      <button onClick={() => inline.setField('amount', 120)}>edit-amount</button>
      <button onClick={() => inline.setField('note', 'x')}>edit-note</button>
      <span data-testid="draft">{JSON.stringify(inline.draft)}</span>
    </>
  );
}

type BarProps = Partial<React.ComponentProps<typeof InlineEditSaveBar>>;

function renderBar(update: ReturnType<typeof vi.fn>, extra: BarProps = {}) {
  const data = { updated_at: 'v1', amount: 100 };
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <RecordContextProvider objectName="expense" recordId="e1" data={data} dataSource={{ update } as any}>
        <InlineEditProvider canEdit>
          <Harness />
          <InlineEditSaveBar dataSource={{ update }} objectName="expense" recordId="e1" data={data} refresh={vi.fn()} {...extra} />
        </InlineEditProvider>
      </RecordContextProvider>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByText('edit-enter'));
  fireEvent.click(screen.getByText('edit-amount'));
}

const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

afterEach(cleanup);

describe('InlineEditSaveBar: a save the starting environment did not execute (objectstack#43218)', () => {
  it('says so as a warning, keeps the draft, offers Save again, one request', async () => {
    const update = vi.fn().mockRejectedValue(declared());
    renderBar(update);
    fireEvent.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(NOT_SUBMITTED);
    expect(alert.textContent).toContain('Click "Save" again');
    expect(alert.className).toContain('bg-warning-subtle');
    expect(alert.className).not.toContain('text-destructive');
    expect(JSON.parse(screen.getByTestId('draft').textContent!)).toEqual({ amount: 120 });
    await waitFor(() => expect(save().disabled).toBe(false));
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a plain 503', Object.assign(new Error('Service Unavailable'), { httpStatus: 503 })],
    ['a rejected fetch', new TypeError('Failed to fetch')],
  ])('%s stays a failure', async (_name, err) => {
    renderBar(vi.fn().mockRejectedValue(err));
    fireEvent.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain(NOT_SUBMITTED);
    expect(alert.className).toContain('text-destructive');
  });

  it('a re-read refused after the write landed does not say the save was left out', async () => {
    const update = vi.fn().mockResolvedValue({ id: 'e1' });
    renderBar(update, { refresh: vi.fn().mockRejectedValue(declared()) });
    fireEvent.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain(NOT_SUBMITTED);
  });

  it('field by field: said when the first field met the answer, not once one was written', async () => {
    const first = vi.fn().mockRejectedValue(declared());
    renderBar(vi.fn(), { onFieldSave: first });
    fireEvent.click(screen.getByText('edit-note'));
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(NOT_SUBMITTED));
    expect(first).toHaveBeenCalledTimes(1);
    cleanup();

    const second = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(declared());
    renderBar(vi.fn(), { onFieldSave: second });
    fireEvent.click(screen.getByText('edit-note'));
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByRole('alert').textContent).not.toContain(NOT_SUBMITTED));
    expect(second).toHaveBeenCalledTimes(2);
  });
});

describe('InlineEditSaveBar: a crash once a write of the save is stored (objectstack#46557)', () => {
  const crash = () => Object.assign(new Error('Internal server error'), { httpStatus: 500, code: 'INTERNAL_ERROR' });
  const UNFINISHED = 'The action did not finish';

  it('a re-read that crashes after the write landed does not say the save did not finish', async () => {
    const update = vi.fn().mockResolvedValue({ id: 'e1' });
    renderBar(update, { refresh: vi.fn().mockRejectedValue(crash()) });
    fireEvent.click(save());
    const alert = await screen.findByRole('alert');
    expect(update).toHaveBeenCalledTimes(1);
    expect(alert.textContent).not.toContain(UNFINISHED);
  });

  it('field by field: the line names the field that crashed once an earlier one is stored', async () => {
    const onFieldSave = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(crash());
    renderBar(vi.fn(), { onFieldSave, fieldLabelFor: (name) => ({ amount: 'Amount', note: 'Note' })[name] });
    fireEvent.click(screen.getByText('edit-note'));
    fireEvent.click(save());
    const alert = await screen.findByRole('alert');
    expect(onFieldSave).toHaveBeenCalledTimes(2);
    expect(alert.textContent).toContain(`Note: ${UNFINISHED}`);
    expect(alert.textContent).not.toContain('Internal server error');
  });
});
