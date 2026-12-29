/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/**
 * The identity import's row codes read as the wizard's own sentences
 * (objectstack#40303).
 *
 * `POST /auth/admin/import-users` refuses a row with an upper-case code
 * (`INVALID_EMAIL`, `USER_ALREADY_EXISTS`, …) and an English sentence. The
 * wizard reads the code, labels the column it names, and does not repeat a
 * server refusal of an email cell its own check already flagged.
 *
 * Driven through the real wizard and a stubbed data source.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ImportWizard } from './ImportWizard';
import type { ImportRecordsResult } from '@object-ui/types';

type WizardField = React.ComponentProps<typeof ImportWizard>['fields'][number];

const FIELDS: WizardField[] = [
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'name', label: 'Name', type: 'text' },
];
const WAIT = { timeout: 6000 };

afterEach(() => { vi.restoreAllMocks(); });

function pasteRows(text: string) {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData: { getData: (type: string) => string };
  };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  act(() => { window.dispatchEvent(evt); });
}

async function openPreview(dataSource: unknown) {
  render(<ImportWizard objectName="sys_user" fields={FIELDS} dataSource={dataSource} open onOpenChange={() => {}} />);
  pasteRows('Email\tName\ntaken@example.com\tTaken\nnot-an-email\tBad\nfresh@example.com\tFresh');
  const next = await screen.findByTestId('import-next-btn');
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  return screen.findByTestId('import-run-btn');
}

/** What the identity door answers for those rows. */
function result(dryRun: boolean): ImportRecordsResult {
  return {
    object: 'sys_user', dryRun, writeMode: 'insert', total: 3, ok: 1, errors: 2, created: dryRun ? 0 : 1, updated: 0, skipped: 0,
    results: [
      { row: 1, ok: false, action: 'failed', field: 'email', code: 'USER_ALREADY_EXISTS', error: 'A user with this email already exists' },
      { row: 2, ok: false, action: 'failed', code: 'INVALID_EMAIL', error: '"not-an-email" is not a valid email' },
      { row: 3, ok: true, action: 'created' },
    ],
  } as ImportRecordsResult;
}

describe('ImportWizard: identity row codes (objectstack#40303)', () => {
  it('the dry-run findings: the existing user and the bad email each read once, labelled, in the wizard’s words', async () => {
    const importRecords = vi.fn().mockResolvedValue(result(true));
    await openPreview({ importRecords });
    fireEvent.click(screen.getByTestId('import-validate-btn'));
    await screen.findByTestId('import-validate-result');

    const rows = within(screen.getByTestId('import-findings')).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      'Row 1: Email: A user with this email or phone number already exists',
      'Row 2: Email: Not a valid email address',
    ]);
    expect(screen.getByTestId('import-findings')).not.toHaveTextContent('is not a valid email');
  });

  it('the result screen: the same sentences, with the column label the code names', async () => {
    const importRecords = vi.fn().mockResolvedValue(result(false));
    fireEvent.click(await openPreview({ importRecords }));
    await screen.findByTestId('import-close-btn', undefined, WAIT);

    expect(screen.getByText('Row 1: Email: A user with this email or phone number already exists')).toBeInTheDocument();
    expect(screen.getByText('Row 2: Email: Not a valid email address')).toBeInTheDocument();
    expect(screen.queryByText(/is not a valid email/)).not.toBeInTheDocument();
  });
});
