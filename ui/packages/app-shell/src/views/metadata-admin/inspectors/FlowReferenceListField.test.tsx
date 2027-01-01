// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A list whose entries the contract marks as references gets the reference
 * picker on each entry, and stores the array of names the plain list stored.
 * Driven through the field the engine's own approval schema maps to.
 */

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getApprovalNodeConfigJsonSchema } from '@objectstack/spec/automation';
import { MetadataClient } from '@object-ui/data-objectstack';

const CONTRACT_FIELDS = {
  title: { type: 'text', label: 'Title' },
  mobile: { type: 'phone', label: 'Mobile' },
  amount: { type: 'currency', label: 'Amount' },
  account: { type: 'lookup', label: 'Account', reference: 'account' },
  reviewers: { type: 'user', label: 'Reviewers', multiple: true },
  created_by: { type: 'lookup', label: 'Created by', reference: 'sys_user', system: true, readonly: true },
};

const h = vi.hoisted(() => ({ client: undefined as unknown }));

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const fetchImpl = (async (input: RequestInfo | URL) => {
  const u = new URL(String(input));
  const item = u.pathname.match(/\/api\/v1\/meta\/object\/([^/]+)$/);
  if (item && decodeURIComponent(item[1]) === 'contract') {
    return json(200, { type: 'object', name: 'contract', item: { name: 'contract', fields: CONTRACT_FIELDS } });
  }
  if (/\/api\/v1\/meta\/[^/]+$/.test(u.pathname)) return json(200, []);
  return json(404, { success: false, error: { code: 'not_found', message: 'Not found' } });
}) as typeof fetch;
h.client = new MetadataClient({ baseUrl: 'http://meta.test', fetch: fetchImpl });

vi.mock('../useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => h.client,
}));

import { FlowNodeConfigField } from './FlowNodeConfigField';
import { FlowObjectListField } from './FlowObjectListField';
import { jsonSchemaToFlowFields } from './json-schema-to-fields';
import type { FlowConfigField } from './flow-node-config';

afterEach(cleanup);

const EXCLUDED = jsonSchemaToFlowFields(getApprovalNodeConfigJsonSchema())!.find((f) => f.id === 'excludeUsersInFields')!;

const DRAFT = {
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { triggerType: 'record-after-create', objectName: 'contract' } },
    { id: 'review', type: 'approval', label: 'Review', config: {} },
  ],
  edges: [],
};

function mount(initial: unknown, field: FlowConfigField = EXCLUDED) {
  const commits: unknown[] = [];
  function Host() {
    const [value, setValue] = React.useState<unknown>(initial);
    return (
      <FlowNodeConfigField
        field={field}
        value={value}
        onCommit={(v) => { commits.push(v); setValue(v); }}
        locale="en-US"
        context={{ draft: DRAFT, node: DRAFT.nodes[1] }}
      />
    );
  }
  render(<Host />);
  return commits;
}

const boxes = () => screen.queryAllByRole('combobox') as HTMLInputElement[];
const offeredBy = (box: HTMLInputElement) => Array.from(box.list?.options ?? []).map((o) => o.value);

/** The entries' boxes, once the trigger object's fields have arrived. */
async function pickers(count: number): Promise<HTMLInputElement[]> {
  await waitFor(() => expect(boxes()).toHaveLength(count));
  return boxes();
}

describe('a list of references (the approval step’s excluded fields)', () => {
  it('offers the trigger object’s fields on each entry, the ones that hold people first and a phone not among them', async () => {
    mount(['created_by', 'reviewers']);
    for (const box of await pickers(2)) {
      expect(offeredBy(box)).toEqual(['reviewers', 'created_by', 'title', 'mobile', 'amount', 'account']);
    }
  });

  it('adds, changes and removes an entry, and stores an array of names', async () => {
    const commits = mount(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    const [first] = await pickers(1);
    fireEvent.change(first, { target: { value: 'created_by' } });
    fireEvent.blur(first);
    expect(commits.at(-1)).toEqual(['created_by']);

    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    const [, second] = await pickers(2);
    fireEvent.change(second, { target: { value: 'account' } });
    fireEvent.blur(second);
    expect(commits.at(-1)).toEqual(['created_by', 'account']);

    fireEvent.change(second, { target: { value: 'reviewers' } });
    fireEvent.blur(second);
    expect(commits.at(-1)).toEqual(['created_by', 'reviewers']);

    fireEvent.click(screen.getAllByRole('button', { name: 'Remove item' })[0]);
    expect(commits.at(-1)).toEqual(['reviewers']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove item' }));
    expect(commits.at(-1)).toBeUndefined();
  });

  it('shows a stored name the object no longer has, keeps it through an edit beside it, and removes it', async () => {
    const commits = mount(['design_engineer', 'created_by']);
    const [gone, kept] = await pickers(2);
    expect(gone.value).toBe('design_engineer');
    expect(offeredBy(gone)).not.toContain('design_engineer');
    fireEvent.change(kept, { target: { value: 'reviewers' } });
    fireEvent.blur(kept);
    expect(commits.at(-1)).toEqual(['design_engineer', 'reviewers']);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove item' })[0]);
    expect(commits.at(-1)).toEqual(['reviewers']);
  });

  it('CONTROL: a list of any other kind of field keeps the object’s own order', async () => {
    mount(['title'], { ...EXCLUDED, id: 'other', path: ['config', 'other'] });
    const [box] = await pickers(1);
    expect(offeredBy(box)).toEqual(['title', 'mobile', 'amount', 'account', 'reviewers', 'created_by']);
  });

  it('CONTROL: a list with no reference stays plain text boxes', () => {
    const { ref: _ref, ...plain } = EXCLUDED;
    mount(['created_by'], plain);
    expect(screen.getByDisplayValue('created_by')).toBeTruthy();
    expect(boxes()).toHaveLength(0);
  });
});

describe('a list of references as a column', () => {
  it('gets the picker and commits the array on its row', async () => {
    const onCommit = vi.fn();
    render(
      <FlowObjectListField
        label="Rules"
        columns={[{ key: 'fields', label: 'Fields', kind: 'stringList', ref: EXCLUDED.ref }]}
        value={[{ fields: ['title'] }]}
        onCommit={onCommit}
        addLabel="Add"
        removeLabel="Remove"
        emptyLabel="None"
        context={{ draft: DRAFT, node: DRAFT.nodes[1] }}
      />,
    );
    const [box] = await pickers(1);
    expect(offeredBy(box)).toContain('account');
    fireEvent.change(box, { target: { value: 'account' } });
    fireEvent.blur(box);
    expect(onCommit.mock.calls.at(-1)![0]).toEqual([{ fields: ['account'] }]);
  });
});
