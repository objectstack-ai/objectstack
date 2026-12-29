/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */
/**
 * objectstack#44828 — the refusals of the record blocks and the words of the
 * history timeline read the bundle, the counted one in its plural forms.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { MePermissionsProvider } from '@object-ui/permissions';
import { RecordContextProvider } from '@object-ui/react';
import { HistoryTimeline } from '../HistoryTimeline';
import { RecordDetailsRenderer } from '../renderers/record-details';
import { RecordHighlightsRenderer } from '../renderers/record-highlights';
import { RecordQuickActionsRenderer } from '../renderers/record-quick-actions';
import { RecordRelatedListRenderer } from '../renderers/record-related-list';

afterEach(cleanup);

const providerFor = (language: string) =>
  function Provider({ children }: { children: React.ReactNode }) {
    return (
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        {children}
      </I18nProvider>
    );
  };

const bits = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };
const NOBODY = {
  authenticated: true, userId: 'u', tenantId: 't', positions: [], hasAnyQueue: false, objectsUsingQueues: [],
  permissionSets: [], systemPermissions: [], fields: {}, objects: { crm_account: bits, crm_contact: bits },
};
const gate = { requiredPermissions: ['crm.manage'] };

const EN = {
  details: 'Insufficient permissions to view details.', highlights: 'Insufficient permissions to view highlights.',
  quick: 'Insufficient permissions to view quick actions.', related: 'Insufficient permissions to view related list.',
  empty: 'No history yet', one: '1 field populated', two: '2 fields populated',
};
const DE: typeof EN = {
  details: 'Keine ausreichenden Berechtigungen zum Anzeigen der Details.',
  highlights: 'Keine ausreichenden Berechtigungen zum Anzeigen der wichtigsten Felder.',
  quick: 'Keine ausreichenden Berechtigungen zum Anzeigen der Schnellaktionen.',
  related: 'Keine ausreichenden Berechtigungen zum Anzeigen der verknüpften Datensätze.',
  empty: 'Noch kein Verlauf', one: '1 Feld ausgefüllt', two: '2 Felder ausgefüllt',
};

describe.each([
  ['German', providerFor('de'), DE],
  ['English', providerFor('en'), EN],
  ['no provider', undefined, EN],
] as const)('the record page in %s', (_name, wrapper, w) => {
  it('each block the reader may not see', async () => {
    render(
      <MePermissionsProvider initialPermissions={NOBODY as never}>
        <RecordContextProvider objectName="crm_account" recordId="r" data={{ id: 'r' }} dataSource={{ find: vi.fn(async () => []) } as never}>
          <RecordDetailsRenderer schema={{ fields: ['name'], ...gate } as never} />
          <RecordHighlightsRenderer schema={{ fields: ['name'], ...gate } as never} />
          <RecordQuickActionsRenderer schema={{ actionNames: ['a'], ...gate } as never} />
          <RecordRelatedListRenderer schema={{ objectName: 'crm_contact', relationshipField: 'account', ...gate } as never} />
        </RecordContextProvider>
      </MePermissionsProvider>,
      { wrapper },
    );
    for (const words of [w.details, w.highlights, w.quick, w.related]) {
      expect(await screen.findByText(words)).toBeInTheDocument();
    }
  });

  it('a timeline with nothing in it, and what a created record filled in', () => {
    render(<HistoryTimeline entries={[]} />, { wrapper });
    expect(screen.getByText(w.empty)).toBeInTheDocument();
    cleanup();
    const change = (field: string) => ({ field, oldValue: null, newValue: 'x' });
    const created = (id: string, fields: string[]) => ({ id, action: 'create', createdAt: '2026-01-01T00:00:00Z', changes: fields.map(change) });
    render(<HistoryTimeline entries={[created('1', ['a']), created('2', ['a', 'b'])] as never} />, { wrapper });
    expect(screen.getByText(w.one)).toBeInTheDocument();
    expect(screen.getByText(w.two)).toBeInTheDocument();
  });
});
