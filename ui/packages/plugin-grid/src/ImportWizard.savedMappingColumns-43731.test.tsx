/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * A saved mapping and the columns of the file it is asked to read
 * (objectstack#43731).
 *
 * The object's only saved mapping was applied to any file. With none of its
 * source columns in the file every row failed as "required", and the mapping
 * step had said nothing. These pins drive the real wizard:
 *   - applied by itself only when it can read the file, decided per file until
 *     the user chooses by hand;
 *   - picked by hand, each source column the file lacks is named, and Next is
 *     held only when a required field or the match key loses its source;
 *   - a header the preview matches in another letter case travels under the
 *     mapping's own spelling, the one the server reads.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ImportWizard } from './ImportWizard';
import type { SavedMapping } from './savedMapping';
import type { ImportRecordsResult, ImportRequestOptions } from '@object-ui/types';

beforeAll(() => {
  // Radix Select reads these on open; happy-dom lacks them.
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = vi.fn(() => false);
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
});

type WizardProps = React.ComponentProps<typeof ImportWizard>;

const FIELDS: WizardProps['fields'] = [
  { name: 'subject', label: 'Subject', type: 'text', required: true },
  { name: 'priority', label: 'Priority', type: 'text' },
  { name: 'phone', label: 'Phone', type: 'text' },
];

/** The card's own case: an old system's export, and a file from another one. */
const OLD_SYSTEM: SavedMapping = {
  name: 'old_system', label: 'Old system', targetObject: 'task', mode: 'insert',
  fieldMapping: [
    { source: 'Title', target: 'subject' },
    { source: 'Level', target: 'priority' },
    { source: 'Mobile', target: 'phone' },
  ],
};
const UPSERT: SavedMapping = {
  ...OLD_SYSTEM, name: 'old_sync', label: 'Old sync', mode: 'upsert', upsertKey: ['phone'],
};
const OTHER_FILE = 'Subject\tPriority\tPhone\tHours\nCall Ada\tHigh\t555\t2';
const OWN_FILE = 'Title\tLevel\tMobile\nCall Ada\tHigh\t555';

/** Paste TSV into the upload step via the wizard's window-level handler. */
function pasteRows(text: string) {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData: { getData: (type: string) => string };
  };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  act(() => { window.dispatchEvent(evt); });
}

function open(props: Partial<WizardProps>) {
  const sent: ImportRequestOptions[] = [];
  const importRecords = vi.fn(async (_object: string, request: ImportRequestOptions): Promise<ImportRecordsResult> => {
    sent.push(request);
    return {
      object: 'task', dryRun: request.dryRun === true, writeMode: 'insert', total: 1,
      ok: 1, errors: 0, created: 1, updated: 0, skipped: 0,
      results: [{ row: 1, ok: true, action: 'created' }],
    };
  });
  const onComplete = vi.fn();
  render(
    <ImportWizard
      objectName="task" fields={FIELDS} dataSource={{ importRecords } as never}
      open onOpenChange={() => {}} onComplete={onComplete} {...props}
    />,
  );
  return { sent, onComplete };
}

const trigger = () => screen.getByTestId('import-saved-mapping-select');
const summary = () => screen.queryByTestId('import-saved-mapping-summary');
const next = () => screen.getByTestId('import-next-btn');
const missingNotes = () => screen.queryAllByTestId(/^import-source-missing-/).map((el) => el.textContent?.trim());

/** Load a file and let the mapping step settle, the once-per-file decision included. */
async function load(tsv: string) {
  pasteRows(tsv);
  await screen.findByTestId('import-saved-mapping-bar');
  await act(async () => { await Promise.resolve(); });
}
const back = () => fireEvent.click(screen.getByRole('button', { name: /Back/ }));

async function pick(name: string | RegExp) {
  fireEvent.pointerDown(trigger(), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name }));
}
const MANUAL = '— Map columns manually —';

async function runImport({ sent, onComplete }: ReturnType<typeof open>) {
  await waitFor(() => expect(next()).toBeEnabled());
  fireEvent.click(next());
  const run = await screen.findByTestId('import-run-btn');
  await waitFor(() => expect(run).toBeEnabled());
  fireEvent.click(run);
  await waitFor(() => expect(onComplete).toHaveBeenCalled());
  return sent.filter((r) => !r.dryRun)[0];
}

describe('the only saved mapping, applied by itself', () => {
  it('is left alone when the file has none of its columns: the step opens on automatic matching', async () => {
    const wizard = open({ savedMappings: [OLD_SYSTEM] });
    await load(OTHER_FILE);

    expect(trigger()).toHaveTextContent(MANUAL);
    expect(summary()).not.toBeInTheDocument();
    expect(screen.getByTestId('import-automatch-summary')).toBeInTheDocument();
    const request = await runImport(wizard);
    expect(request).not.toHaveProperty('mappingName');
    expect(request.rows).toEqual([expect.objectContaining({ subject: 'Call Ada', priority: 'High', phone: '555' })]);
  });

  it('is applied when the file has its columns, and nothing is named missing', async () => {
    const wizard = open({ savedMappings: [OLD_SYSTEM] });
    await load(OWN_FILE);

    expect(trigger()).toHaveTextContent('Old system');
    expect(missingNotes()).toEqual([]);
    expect(await runImport(wizard)).toMatchObject({
      mappingName: 'old_system', rows: [{ Title: 'Call Ada', Level: 'High', Mobile: '555' }],
    });
  });

  it('is applied when only an optional column is missing, and that column is named', async () => {
    open({ savedMappings: [OLD_SYSTEM] });
    await load('Title\tMobile\nCall Ada\t555');

    expect(trigger()).toHaveTextContent('Old system');
    expect(missingNotes()).toEqual(['no Level column']);
    expect(next()).toBeEnabled();
  });

  it('is left alone when a required field loses its source', async () => {
    open({ savedMappings: [OLD_SYSTEM] });
    await load('Level\tMobile\nHigh\t555');

    expect(trigger()).toHaveTextContent(MANUAL);
  });

  it('is applied when it reads no column at all, as before', async () => {
    open({
      savedMappings: [{
        ...OLD_SYSTEM,
        fieldMapping: [{ source: 'x', target: 'subject', transform: 'constant', params: { value: 'Follow up' } }],
      }],
    });
    await load(OTHER_FILE);

    expect(trigger()).toHaveTextContent('Old system');
    expect(missingNotes()).toEqual([]);
    expect(next()).toBeEnabled();
  });
});

describe('a saved mapping picked by hand', () => {
  it('names the columns the file lacks and holds Next, saying which required field has no source', async () => {
    open({ savedMappings: [OLD_SYSTEM] });
    await load(OTHER_FILE);
    await pick('Old system');

    expect(missingNotes()).toEqual(['no Title column', 'no Level column', 'no Mobile column']);
    expect(next()).toBeDisabled();
    const hint = screen.getByTestId('import-missing-required');
    expect(hint).toHaveTextContent('Subject (subject)');
    expect(hint).not.toHaveTextContent('Priority');
    expect(next()).toHaveAccessibleDescription(hint.textContent ?? '');

    await pick(MANUAL);
    expect(next()).toBeEnabled();
  });

  it('holds Next when an upsert loses its match key: every row would be created', async () => {
    open({ savedMappings: [UPSERT] });
    await load('Title\tLevel\nCall Ada\tHigh');
    expect(trigger(), 'and it is not applied by itself').toHaveTextContent(MANUAL);
    await pick('Old sync');

    expect(next()).toBeDisabled();
    expect(screen.getByTestId('import-missing-required')).toHaveTextContent('Phone (phone)');
  });

  it('does not hold an upsert for a required field, which a matched row already has', async () => {
    open({ savedMappings: [UPSERT] });
    await load('Mobile\tLevel\n555\tHigh');

    expect(trigger()).toHaveTextContent('Old sync');
    expect(missingNotes()).toEqual(['no Title column']);
    expect(next()).toBeEnabled();
  });
});

describe('a header in another letter case', () => {
  it('travels under the mapping’s own spelling, as JSON rows and as CSV text', async () => {
    const wizard = open({ savedMappings: [OLD_SYSTEM] });
    await load('title\tLEVEL\tMobile\tHours\nCall Ada\tHigh\t555\t2');
    expect(trigger()).toHaveTextContent('Old system');
    expect((await runImport(wizard)).rows).toEqual([{ Title: 'Call Ada', Level: 'High', Mobile: '555', Hours: '2' }]);
  });

  it('reaches a CSV-declared mapping the same way', async () => {
    const wizard = open({ savedMappings: [{ ...OLD_SYSTEM, sourceFormat: 'csv' }] });
    await load('title\tLEVEL\tMobile\nCall Ada\tHigh\t555');
    expect((await runImport(wizard)).csv?.split(/\r?\n/)[0]).toBe('Title,Level,Mobile');
  });
});

describe('the wizard’s own template, whose required headers carry a mark (objectstack#44464)', () => {
  const OWN_LABELS: SavedMapping = {
    ...UPSERT, name: 'own_labels', label: 'Own labels', upsertKey: ['subject'],
    fieldMapping: [
      { source: 'Subject', target: 'subject', transform: 'uppercase' },
      { source: 'Priority', target: 'priority' },
      { source: 'Phone', target: 'phone' },
    ],
  };

  it('applies the only mapping by itself, and sends its columns under the mapping’s names', async () => {
    const wizard = open({ savedMappings: [OWN_LABELS] });
    await load('Subject *\tPriority\tPhone\nCall Ada\tHigh\t555');

    expect(trigger()).toHaveTextContent('Own labels');
    expect(missingNotes()).toEqual([]);
    expect(await runImport(wizard)).toMatchObject({
      mappingName: 'own_labels', rows: [{ Subject: 'Call Ada', Priority: 'High', Phone: '555' }],
    });
  });

  it('picked by hand among several, names no missing column and no longer holds Next', async () => {
    open({ savedMappings: [OLD_SYSTEM, OWN_LABELS] });
    await load('Subject *\tPriority\tPhone\nCall Ada\tHigh\t555');
    await pick('Own labels');

    expect(missingNotes()).toEqual([]);
    expect(next()).toBeEnabled();
  });
});

describe('a second file in the same opening', () => {
  it('that has the columns applies the mapping the first file could not feed', async () => {
    open({ savedMappings: [OLD_SYSTEM] });
    await load(OTHER_FILE);
    back();
    await load(OWN_FILE);

    await waitFor(() => expect(trigger()).toHaveTextContent('Old system'));
  });

  it('that lacks them drops a mapping nobody picked, and its write mode', async () => {
    const wizard = open({ savedMappings: [UPSERT] });
    await load(OWN_FILE);
    expect(trigger()).toHaveTextContent('Old sync');
    back();
    await load(OTHER_FILE);

    expect(trigger()).toHaveTextContent(MANUAL);
    const request = await runImport(wizard);
    expect(request).toMatchObject({ writeMode: 'insert' });
    expect(request).not.toHaveProperty('mappingName');
  });

  it('keeps the mapping the user picked, and names what is missing', async () => {
    open({ savedMappings: [OLD_SYSTEM] });
    await load(OWN_FILE);
    await pick(MANUAL);
    await pick('Old system');
    back();
    await load(OTHER_FILE);

    expect(trigger()).toHaveTextContent('Old system');
    expect(next()).toBeDisabled();
  });

  it('keeps the user’s manual mapping', async () => {
    open({ savedMappings: [OLD_SYSTEM] });
    await load(OWN_FILE);
    await pick(MANUAL);
    back();
    await load(OWN_FILE);

    expect(trigger()).toHaveTextContent(MANUAL);
  });
});
