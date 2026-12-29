/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44855 — `record:quick_actions` and `record:alert`'s call to action
 * wait while the page holds unsaved changes, as the page header's actions do,
 * and say why.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

const SUBMIT = { name: 'submit', label: 'Submit', type: 'script', target: '1', locations: ['record_section'] };

// Only the metadata fetch behind the alert's CTA is doubled.
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return { ...actual, useMetadataItem: () => ({ item: { actions: [SUBMIT] } }) };
});

import { ActionProvider, RecordChangesProvider, RecordContextProvider, useReportRecordChanges } from '@object-ui/react';
import { RecordAlertRenderer } from '../record-alert';
import { RecordQuickActionsRenderer } from '../record-quick-actions';

function Changed({ unsaved }: { unsaved: boolean }) {
  useReportRecordChanges({ unsaved, saving: false });
  return null;
}
const page = (block: React.ReactElement, unsaved: boolean) => (
  <RecordContextProvider objectName="order" recordId="o-1" data={{ id: 'o-1' }}>
    <ActionProvider>
      <RecordChangesProvider>
        <Changed unsaved={unsaved} />
        {block}
      </RecordChangesProvider>
    </ActionProvider>
  </RecordContextProvider>
);

describe('record blocks hold their action over unsaved changes (objectstack#44855)', () => {
  it.each([
    ['record:quick_actions', <RecordQuickActionsRenderer schema={{ actions: [SUBMIT], location: 'record_section' } as any} />],
    ['record:alert', <RecordAlertRenderer schema={{ properties: { title: 'Ready', action: { actionName: 'submit' } } } as any} />],
  ])('%s: off with the reason, on again once nothing is unsaved', (_name, block) => {
    const { rerender } = render(page(block, true));
    const button = () => screen.getByRole('button', { name: 'Submit' });
    expect(button()).toBeDisabled();
    expect(button()).toHaveAccessibleDescription('Unsaved changes');
    rerender(page(block, false));
    expect(button()).toBeEnabled();
    expect(button()).not.toHaveAccessibleDescription();
  });
});
