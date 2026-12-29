/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * The parts of an address in the real wizard (objectstack#44370): offered beside
 * their field, exclusive with it, enough for a required address, never a match
 * key, and sent under the key the import door assembles.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ImportWizard } from './ImportWizard';
import type { ImportRecordsResult, ImportRequestOptions, ImportRowResult } from '@object-ui/types';

beforeAll(() => {
  // Radix Select reads these on open; happy-dom lacks them.
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = vi.fn(() => false);
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn();
});

const FIELDS: React.ComponentProps<typeof ImportWizard>['fields'] = [
  { name: 'full_name', label: 'Name', type: 'text' },
  { name: 'mailing_address', label: 'Mailing Address', type: 'address', required: true },
];

function pasteRows(text: string) {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData: { getData: (type: string) => string };
  };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  act(() => { window.dispatchEvent(evt); });
}

async function open(tsv: string, dataSource?: object, result?: ImportRowResult) {
  const sent: ImportRequestOptions[] = [];
  const importRecords = vi.fn(async (_object: string, request: ImportRequestOptions): Promise<ImportRecordsResult> => {
    sent.push(request);
    return {
      object: 'contact', dryRun: request.dryRun === true, writeMode: 'insert', total: 1,
      ok: result ? 0 : 1, errors: result ? 1 : 0, created: result ? 0 : 1, updated: 0, skipped: 0,
      results: [result ?? { row: 1, ok: true, action: 'created' }],
    };
  });
  const onComplete = vi.fn();
  render(
    <ImportWizard
      objectName="contact" fields={FIELDS} dataSource={(dataSource ?? { importRecords }) as never}
      open onOpenChange={() => {}} onComplete={onComplete} savedMappings={[]}
    />,
  );
  pasteRows(tsv);
  await screen.findByTestId('import-next-btn');
  return { sent, onComplete };
}

const next = () => screen.getByTestId('import-next-btn');
const columnSelect = (header: string) => within(screen.getByText(header).closest('tr')!).getByRole('combobox');

async function options(header: string) {
  fireEvent.pointerDown(columnSelect(header), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  return within(await screen.findByRole('listbox'));
}
async function map(header: string, option: string) {
  fireEvent.click((await options(header)).getByRole('option', { name: option }));
}
async function run({ onComplete }: { onComplete: ReturnType<typeof vi.fn> }) {
  await waitFor(() => expect(next()).toBeEnabled());
  fireEvent.click(next());
  const button = await screen.findByTestId('import-run-btn');
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(onComplete).toHaveBeenCalled());
}

describe('the parts of an address in the import wizard', () => {
  it('a part is picked by hand, satisfies the required address, and closes the whole field', async () => {
    const wizard = await open('Name\tTown\tRoad\nAda\tSpringfield\t1 Main St');
    expect(screen.getByTestId('import-missing-required')).toHaveTextContent('Mailing Address');
    expect(next()).toBeDisabled();

    await map('Town', 'Mailing Address › City');
    expect(screen.queryByTestId('import-missing-required')).not.toBeInTheDocument();
    const list = await options('Road');
    expect(list.getByRole('option', { name: 'Mailing Address *' })).toHaveAttribute('aria-disabled', 'true');
    expect(list.getByRole('option', { name: 'Mailing Address › City' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(list.getByRole('option', { name: 'Mailing Address › Street Address' }));

    await run(wizard);
    expect(wizard.sent.at(-1)!.rows).toEqual([
      { full_name: 'Ada', 'mailing_address.city': 'Springfield', 'mailing_address.street': '1 Main St' },
    ]);
  });

  it('the headings of the import template map themselves', async () => {
    const wizard = await open('Name\tMailing Address *\tmailing_address.street\tmailing_address.postalCode\nAda\t\t1 Main St\t62701');
    await run(wizard);
    expect(wizard.sent.at(-1)!.rows).toEqual([
      { full_name: 'Ada', 'mailing_address.street': '1 Main St', 'mailing_address.postalCode': '62701' },
    ]);
  });

  it('a part is never offered as a match key', async () => {
    await open('Name\tCity\nAda\tSpringfield');
    await waitFor(() => expect(next()).toBeEnabled());
    fireEvent.click(next());
    await screen.findByTestId('import-run-btn');
    fireEvent.pointerDown(screen.getByTestId('import-writemode-select'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(within(await screen.findByRole('listbox')).getAllByRole('option')[1]);
    const keys = await screen.findByTestId('import-matchfields');
    expect(keys).toHaveTextContent('Name');
    expect(keys).not.toHaveTextContent('Mailing Address');
  });

  it('the per-row create, which reaches no import door, puts the parts together itself', async () => {
    const create = vi.fn(async () => ({}));
    const wizard = await open('Name\tCity\tCountry\nAda\tSpringfield\t', { create });
    await run(wizard);
    expect(create).toHaveBeenCalledWith('contact', { full_name: 'Ada', mailing_address: { city: 'Springfield' } });
  });
});
