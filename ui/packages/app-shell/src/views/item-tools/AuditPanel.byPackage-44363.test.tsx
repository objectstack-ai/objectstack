// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44363 — the audit tab of a name two packages hold. The panel
 * names the package the item is opened under, as the Versions tab beside it
 * does, and says in words how many records the answer left out because they
 * name no package: the trail shown is not the whole record of the name.
 *
 * Real: the panel and the zh rows. Stubbed: the metadata client.
 */

import '@testing-library/jest-dom/vitest';
// The panel's source loads it lazily; paid during collection, never in a clocked case.
import '@objectstack/spec/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { MetadataAuditEntry, MetadataClient } from '@object-ui/data-objectstack';
import { AuditPanel } from './AuditPanel';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

const ENTRY: MetadataAuditEntry = {
  id: 'evt_1',
  occurredAt: '2026-08-18T09:00:00.000Z',
  actor: 'system',
  source: 'protocol.saveMetaItem',
  operation: 'save',
  outcome: 'allowed',
  code: 'ok',
  lockState: 'none',
  lockOverridden: false,
  requestId: null,
  note: null,
};

const audit = vi.fn();
const client = { audit } as unknown as MetadataClient;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const mount = (answer: unknown, props: Partial<React.ComponentProps<typeof AuditPanel>> = {}) => {
  audit.mockResolvedValue(answer);
  render(<AuditPanel type="dashboard" name="sales" client={client} packageId="com.acme.alpha" {...props} />);
};

describe('AuditPanel reads the trail of the package the item is opened under (objectstack#44363)', () => {
  it('names the package, and not for a type the door refuses it on', async () => {
    mount({ events: [ENTRY], omittedWithoutPackage: 0 });
    await waitFor(() => expect(audit).toHaveBeenLastCalledWith('dashboard', 'sales', { limit: 100, packageId: 'com.acme.alpha' }));
    cleanup();
    mount({ events: [ENTRY] }, { type: 'object' });
    await waitFor(() => expect(audit).toHaveBeenLastCalledWith('object', 'sales', { limit: 100 }));
  });

  it.each([
    ['en-US', 1, '1 more record is not shown: it does not say which package it belongs to.'],
    ['en-US', 3, '3 more records are not shown: they do not say which package they belong to.'],
    ['zh-CN', 3, '另有 3 条记录没有列出：它们没有写明属于哪个包。'],
  ])('%s: says that %i records were left out', async (locale, omittedWithoutPackage, sentence) => {
    mount({ events: [ENTRY], omittedWithoutPackage }, { locale });
    await waitFor(() => expect(screen.getByTestId('audit-omitted')).toHaveTextContent(sentence));
  });

  it('with no row of its own and some left out, never says that no attempt was recorded', async () => {
    mount({ events: [], omittedWithoutPackage: 2 });
    await waitFor(() => expect(screen.getByTestId('audit-empty')).toHaveTextContent('No record names this package'));
    expect(screen.getByTestId('audit-empty')).not.toHaveTextContent('No save, publish, rollback, delete or reset attempts');
    expect(screen.getByTestId('audit-omitted')).toBeInTheDocument();
  });

  it('CONTROL: nothing left out, nothing said, and the empty state is the one it was', async () => {
    mount({ events: [], omittedWithoutPackage: 0 });
    await waitFor(() => expect(screen.getByTestId('audit-empty')).toHaveTextContent('No audit events yet'));
    expect(screen.queryByTestId('audit-omitted')).toBeNull();
  });
});
