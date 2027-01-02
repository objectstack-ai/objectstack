/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * The result step names the columns the import did not save (objectstack#48381).
 *
 * A file that fills a read-only field creates its rows without that value, and
 * the server says so on each row (`droppedFields`). The wizard read only the
 * counts, so the person was told "1 created" and nothing more.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import zhHans from '@object-ui/i18n/locales/zh-Hans';
import type { ImportJobProgressInfo, ImportRowResult } from '@object-ui/types';
import { ImportWizard } from './ImportWizard';
import { unsavedColumnsOf } from './ImportUnsavedColumns';

registerBuiltInLocale('zh-Hans', zhHans);

const WAIT = { timeout: 6000 };
const FIELDS = [
  { name: 'name', label: 'Name', type: 'text' },
  { name: 'status', label: 'Status', type: 'select', matchOnly: true, options: [{ value: 'open', label: 'Open' }, { value: 'solved', label: 'Solved' }] },
];

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const dropped = (field: string, reason: string) => ({ object: 'ticket', fields: [field], reason }) as NonNullable<ImportRowResult['droppedFields']>[number];
const created = (row: number, ...droppedFields: NonNullable<ImportRowResult['droppedFields']>): ImportRowResult => ({
  row, ok: true, action: 'created', id: `t${row}`, ...(droppedFields.length > 0 ? { droppedFields } : {}),
});

/** Paste a file, go through the mapping step, and run the import. */
async function runImport(results: ImportRowResult[], opts: { job?: { truncated: boolean }; language?: string } = {}) {
  const counts = {
    object: 'ticket', total: results.length, created: results.filter((r) => r.ok).length, updated: 0, skipped: 0,
    errors: results.filter((r) => !r.ok).length,
  };
  const job: ImportJobProgressInfo = {
    ...counts, jobId: 'imp_48381', status: 'succeeded', processed: results.length, percentComplete: 100, undoable: false,
  };
  const ds = opts.job
    ? {
      createImportJob: vi.fn(async () => ({ jobId: job.jobId, object: 'ticket', status: 'pending' as const, total: job.total })),
      getImportJobProgress: vi.fn(async () => job),
      getImportJobResults: vi.fn(async () => ({ ...job, results, resultsTruncated: opts.job!.truncated })),
    }
    : { importRecords: vi.fn(async () => ({ ...counts, dryRun: false, writeMode: 'insert' as const, ok: counts.created, results })) };
  const wizard = <ImportWizard objectName="ticket" fields={FIELDS} dataSource={ds} open onOpenChange={() => {}} />;
  render(opts.language
    ? <I18nProvider config={{ defaultLanguage: opts.language, detectBrowserLanguage: false }} persistLanguage={false}>{wizard}</I18nProvider>
    : wizard);
  if (opts.language) await screen.findByText(builtInLocales['zh-Hans'].grid.import.browseFiles, undefined, WAIT);
  const paste = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), {
    clipboardData: { getData: (type: string) => (type === 'text/plain' ? 'Name\tStatus\nPrinter\tSolved' : '') },
  });
  act(() => { window.dispatchEvent(paste); });
  const next = await screen.findByTestId('import-next-btn');
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  const run = await screen.findByTestId('import-run-btn');
  if (opts.job) fireEvent.click(within(await screen.findByTestId('import-opt-background')).getByRole('checkbox'));
  fireEvent.click(run);
  await screen.findByTestId('import-close-btn', undefined, WAIT);
}

describe('ImportWizard: the columns the import did not save', () => {
  it('says that the row was created, and names the read-only column beside it', async () => {
    await runImport([created(1, dropped('status', 'readonly'))]);
    expect(screen.getByText('1 created')).toBeInTheDocument();
    const box = screen.getByTestId('import-unsaved-columns');
    expect(box).toHaveTextContent('Saved — but some fields did not take effectRows');
    expect(within(box).getByTestId('import-unsaved-column-status')).toHaveTextContent(/^Read-only, so it did not take effect: Status1$/);
  });

  it('CONTROL: an import that saved every column says nothing of the kind', async () => {
    await runImport([created(1)]);
    expect(screen.getByText('1 created')).toBeInTheDocument();
    expect(screen.queryByTestId('import-unsaved-columns')).not.toBeInTheDocument();
  });

  it('says it for a background import too, in the language of the dialog', async () => {
    await runImport([created(1, dropped('status', 'readonly'))], { job: { truncated: false }, language: 'zh-Hans' });
    const box = screen.getByTestId('import-unsaved-columns');
    expect(box).toHaveTextContent(`${zhHans.detail.writeStrippedTitle}${builtInLocales['zh-Hans'].grid.import.historyColRows}`);
    expect(within(box).getByTestId('import-unsaved-column-status'))
      .toHaveTextContent(`${zhHans.detail.writeStrippedReadonly.replace('{{fields}}', 'Status')}1`);
  }, 20000);

  it('marks the count as a lower bound when the server reported only some rows', async () => {
    await runImport([created(1, dropped('status', 'readonly'))], { job: { truncated: true } });
    expect(screen.getByTestId('import-unsaved-column-status')).toHaveTextContent(/Status1\+$/);
  }, 20000);

  it('names a column whose reason it does not know, and claims no cause', async () => {
    await runImport([created(1, dropped('status', 'a_later_reason'))]);
    expect(screen.getByTestId('import-unsaved-column-status')).toHaveTextContent('Not applied by the server: Status');
  });
});

describe('unsavedColumnsOf', () => {
  it('counts the rows of each column and reason apart, and leaves out rows that failed', () => {
    const failed: ImportRowResult = { row: 4, ok: false, action: 'failed', droppedFields: [dropped('status', 'readonly')] };
    expect(unsavedColumnsOf([
      created(1, dropped('status', 'readonly')),
      created(2, dropped('status', 'readonly'), dropped('total', 'computed')),
      created(3, dropped('status', 'readonly_when')),
      failed,
    ])).toEqual([
      { field: 'status', reason: 'readonly', rows: 2 },
      { field: 'total', reason: 'computed', rows: 1 },
      { field: 'status', reason: 'readonly_when', rows: 1 },
    ]);
    expect(unsavedColumnsOf(undefined)).toEqual([]);
  });
});
