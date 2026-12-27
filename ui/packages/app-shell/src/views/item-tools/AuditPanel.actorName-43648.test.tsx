// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Audit log tab names people as the Versions tab beside it does
 * (objectstack#43648): an audit row's `actor` is a `sys_user` id, and the
 * panel printed it. `system`, the read's word for a write no user made, is
 * not an id: it is shown as it came and never asked of the directory.
 *
 * Real: `AuditPanel` and its directory hook. Stubbed: the metadata client's
 * `audit` read and the data adapter's `find`.
 */

// Loaded here, not inside a timed case: the source reaches it by a dynamic import.
import '@objectstack/spec/kernel';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { AdapterCtx } from '@object-ui/react';
import type { MetadataAuditEntry, MetadataClient } from '@object-ui/data-objectstack';
import { AuditPanel } from './AuditPanel';

afterEach(cleanup);

function auditRow(id: string, actor: string): MetadataAuditEntry {
  return {
    id,
    occurredAt: '2026-12-22T10:00:00.000Z',
    actor,
    source: 'protocol.saveMetaItem',
    operation: 'save',
    outcome: 'allowed',
    code: 'ok',
    lockState: null,
    lockOverridden: false,
    requestId: null,
    note: null,
  };
}

async function renderActors(find: unknown, actors: string[]) {
  const client: Pick<MetadataClient, 'audit'> = {
    audit: async () => ({ events: actors.map((actor, i) => auditRow(`a_${i}`, actor)) }),
  };
  render(
    <AdapterCtx.Provider value={{ find } as unknown as React.ContextType<typeof AdapterCtx>}>
      <AuditPanel type="object" name="st_ticket" client={client as MetadataClient} locale="en-US" />
    </AdapterCtx.Provider>,
  );
  await waitFor(() => expect(screen.getAllByTestId('audit-actor')).toHaveLength(actors.length));
  return screen.getAllByTestId('audit-actor');
}

describe('AuditPanel names the actor', () => {
  it('shows the user\u2019s name with the id on its title, asked once for every distinct id', async () => {
    const find = vi.fn(async () => ({ data: [{ id: 'u_ada', name: 'Ada Lovelace' }] }));
    const [first, second] = await renderActors(find, ['u_ada', 'u_ada']);

    await waitFor(() => expect(within(first!).getByText('Ada Lovelace')).toHaveAttribute('title', 'u_ada'));
    expect(second).toHaveTextContent(/^Ada Lovelace$/);
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('an id the directory has no row for stays, marked unresolved', async () => {
    const [gone] = await renderActors(vi.fn(async () => ({ data: [] })), ['u_gone']);

    await waitFor(() => expect(gone).toHaveTextContent('u_gone(unresolved user)'));
  });

  it('a write no user made says system, unmarked, and is not asked of the directory', async () => {
    const find = vi.fn(async () => ({ data: [{ id: 'u_ada', name: 'Ada Lovelace' }] }));
    const [person, system] = await renderActors(find, ['u_ada', 'system']);

    await waitFor(() => expect(person).toHaveTextContent('Ada Lovelace'));
    expect(system).toHaveTextContent(/^system$/);
    const [, query] = find.mock.calls[0] as unknown as [string, { $filter: { id: { $in: string[] } } }];
    expect(query.$filter.id.$in).toEqual(['u_ada']);
  });
});
