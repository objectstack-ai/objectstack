/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `queue` sharing-rule recipient (objectstack ADR-0142 D7) is picked from
 * BOTH of a queue's sources: the queues a package declares (the console
 * metadata store's `queue` items) and the organization's own `sys_queue` rows
 * (the data source). One machine name is stored either way.
 *
 * Pinned here: the render condition (both readers, or the text input), the two
 * requests, the merge (declared first, by name), and the committed value. The
 * same kind, fixed, is the `queue-ref` widget (`QueueRefField`), pinned in its
 * own describe below.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MetadataCtx, type MetadataContextValue } from '@object-ui/react';
import { RecipientPickerField } from './RecipientPickerField';
import { QueueRefField } from './QueueRefField';
import { mergeQueueCandidates, queueCandidateLabel } from './queueCandidates';

const DECLARED = [{ name: 'support_intake', label: 'Support Intake' }];
const AUTHORED = [
  { id: 'q_1', name: 'shanghai_desk', label: 'Shanghai Desk' },
  // A row taking a declared queue's name: the server refuses this write, and
  // if one is read anyway the declared queue wins, as the server resolves it.
  { id: 'q_2', name: 'support_intake', label: 'Shadowing Row' },
];

function metadataStore(items: unknown[]): MetadataContextValue & { ensureType: ReturnType<typeof vi.fn> } {
  return {
    apps: [], objects: [], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: vi.fn().mockResolvedValue(items),
    getItem: async () => null,
    getItemsByType: () => [],
  } as any;
}

function dataSourceWith(rows: unknown[]) {
  return { find: vi.fn().mockResolvedValue({ data: rows }) } as any;
}

function renderQueuePicker(store: MetadataContextValue | null, ds: any, value = '', onChange = vi.fn()) {
  const picker = (
    <RecipientPickerField
      value={value}
      onChange={onChange}
      field={{ name: 'recipient_id' } as any}
      dataSource={ds}
      dependentValues={{ recipient_type: 'queue' }}
    />
  );
  return render(store ? <MetadataCtx.Provider value={store}>{picker}</MetadataCtx.Provider> : picker);
}

describe('mergeQueueCandidates — one list from two sources (ADR-0142 D1)', () => {
  it('merges declared items and organization rows by name, declared first, ordered by name', () => {
    expect(mergeQueueCandidates(DECLARED, { data: AUTHORED })).toEqual([
      { name: 'shanghai_desk', label: 'Shanghai Desk', source: 'organization' },
      { name: 'support_intake', label: 'Support Intake', source: 'declared' },
    ]);
  });

  it('reads every result shape a data source returns and skips nameless rows', () => {
    const rows = [{ name: 'a_desk' }, { label: 'no name' }, null];
    expect(mergeQueueCandidates([], rows).map((c) => c.name)).toEqual(['a_desk']);
    expect(mergeQueueCandidates([], { records: rows }).map((c) => c.name)).toEqual(['a_desk']);
    expect(mergeQueueCandidates(undefined, undefined)).toEqual([]);
  });

  it('labels a queue with its machine name beside a differing label', () => {
    expect(queueCandidateLabel({ name: 'support_intake', label: 'Support Intake', source: 'declared' }))
      .toBe('Support Intake (support_intake)');
    expect(queueCandidateLabel({ name: 'a_desk', label: 'a_desk', source: 'organization' })).toBe('a_desk');
  });
});

describe('RecipientPickerField — a queue recipient lists both sources (ADR-0142 D7)', () => {
  it('asks the registry for `queue` items and the data API for `sys_queue` rows', async () => {
    const store = metadataStore(DECLARED);
    const ds = dataSourceWith(AUTHORED);
    renderQueuePicker(store, ds);

    await waitFor(() => expect(store.ensureType).toHaveBeenCalledWith('queue'));
    expect(ds.find).toHaveBeenCalledWith('sys_queue', { $top: 500, $orderby: { name: 'asc' } });
    fireEvent.click(screen.getByRole('combobox'));
    expect(await screen.findByText('Support Intake')).toBeInTheDocument();
    expect(screen.getByText('Shanghai Desk')).toBeInTheDocument();
    // The shadowing row never displaces the declared queue of the same name.
    expect(screen.queryByText('Shadowing Row')).not.toBeInTheDocument();
  });

  it('stores the chosen queue by its machine name, whichever source it came from', async () => {
    const store = metadataStore(DECLARED);
    const onChange = vi.fn();
    renderQueuePicker(store, dataSourceWith(AUTHORED), '', onChange);

    await waitFor(() => expect(store.ensureType).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByText('Shanghai Desk'));
    expect(onChange).toHaveBeenCalledWith('shanghai_desk');
  });

  it('still offers the other source when one read fails', async () => {
    const store = metadataStore(DECLARED);
    const ds = { find: vi.fn().mockRejectedValue(new Error('403')) } as any;
    renderQueuePicker(store, ds);

    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('combobox'));
    expect(await screen.findByText('Support Intake')).toBeInTheDocument();
  });

  it('degrades to the text input when either reader is missing — half a list is not offered', () => {
    const ds = dataSourceWith(AUTHORED);
    renderQueuePicker(null, ds, 'support_intake');
    expect(screen.getByDisplayValue('support_intake')).toBeInTheDocument();
    expect(ds.find).not.toHaveBeenCalled();
  });
});

describe('QueueRefField — a field naming a queue picks it by label, with no kind sibling (`widget: queue-ref`)', () => {
  // `sys_queue_member.queue`: the form's `recipient_type` is the MEMBER's kind,
  // never `queue`, so the widget must not read it.
  const MEMBER_FORM = { recipient_type: 'position', recipient_id: 'sales_manager' };

  function renderQueueRef(store: MetadataContextValue | null, ds: any, value = '', onChange = vi.fn(), dependentValues: Record<string, unknown> = MEMBER_FORM) {
    const field = (
      <QueueRefField
        value={value}
        onChange={onChange}
        field={{ name: 'queue', type: 'text', widget: 'queue-ref' } as any}
        dataSource={ds}
        dependentValues={dependentValues}
      />
    );
    return render(store ? <MetadataCtx.Provider value={store}>{field}</MetadataCtx.Provider> : field);
  }

  it('lists both sources by label on a form whose `recipient_type` names the member, and stores the machine name', async () => {
    const store = metadataStore(DECLARED);
    const ds = dataSourceWith(AUTHORED);
    const onChange = vi.fn();
    renderQueueRef(store, ds, '', onChange);

    await waitFor(() => expect(store.ensureType).toHaveBeenCalledWith('queue'));
    expect(ds.find).toHaveBeenCalledWith('sys_queue', { $top: 500, $orderby: { name: 'asc' } });
    // The member kind is never read: no position registry, no "pick a type first" hint.
    expect(store.ensureType).not.toHaveBeenCalledWith('position');
    fireEvent.click(screen.getByRole('combobox'));
    expect(await screen.findByText('Support Intake')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Shanghai Desk'));
    expect(onChange).toHaveBeenCalledWith('shanghai_desk');
  });

  it('names a stored queue by its label on the closed picker and on the read-only face', async () => {
    const store = metadataStore(DECLARED);
    const { unmount } = renderQueueRef(store, dataSourceWith(AUTHORED), 'shanghai_desk');
    expect(await screen.findByText('Shanghai Desk')).toBeInTheDocument();
    unmount();

    render(
      <MetadataCtx.Provider value={store}>
        <QueueRefField value="support_intake" onChange={vi.fn()} readonly field={{ name: 'queue' } as any} dataSource={dataSourceWith(AUTHORED)} />
      </MetadataCtx.Provider>,
    );
    expect(await screen.findByText('Support Intake')).toBeInTheDocument();
  });

  it('keeps a stored name neither list holds on screen and in the value — a deleted queue survives a save', async () => {
    const store = metadataStore(DECLARED);
    const onChange = vi.fn();
    renderQueueRef(store, dataSourceWith(AUTHORED), 'retired_desk', onChange);

    await waitFor(() => expect(store.ensureType).toHaveBeenCalled());
    expect(await screen.findByText('retired_desk')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox'));
    expect(await screen.findByText('Shanghai Desk')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the queue when the member kind changes — the reset belongs to the recipient, not the queue', async () => {
    const store = metadataStore(DECLARED);
    const ds = dataSourceWith(AUTHORED);
    const onChange = vi.fn();
    const { rerender } = renderQueueRef(store, ds, 'shanghai_desk', onChange, { recipient_type: 'user' });
    rerender(
      <MetadataCtx.Provider value={store}>
        <QueueRefField
          value="shanghai_desk"
          onChange={onChange}
          field={{ name: 'queue' } as any}
          dataSource={ds}
          dependentValues={{ recipient_type: 'team' }}
        />
      </MetadataCtx.Provider>,
    );
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is the plain text box, taking any typed name, when either reader is missing', () => {
    const ds = dataSourceWith(AUTHORED);
    const onChange = vi.fn();
    renderQueueRef(null, ds, 'support_intake', onChange);
    const input = screen.getByDisplayValue('support_intake');
    fireEvent.change(input, { target: { value: 'weixiu_zu' } });
    expect(onChange).toHaveBeenCalledWith('weixiu_zu');
    expect(ds.find).not.toHaveBeenCalled();
  });
});
