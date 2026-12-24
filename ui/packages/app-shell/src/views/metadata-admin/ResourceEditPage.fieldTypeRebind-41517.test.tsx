// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41517 + objectstack#41697 — two rules for the Studio's field
 * pickers, pinned on the real `MetadataResourceEditPage`:
 *
 * 1. A field picker row that declares `acceptedFieldTypes` offers only the
 *    fields of those types. The agent's write-back Field picker lists the
 *    text, textarea and markdown fields a run can write into, not every field
 *    of the object; a stored field of another type stays shown, marked.
 * 2. When the AUTHOR changes the bound object, a picked field the new object
 *    lacks is cleared, once the new object's catalog has loaded; a field it
 *    also has stays. A saved item that is only LOADED is never pruned
 *    (objectui#6247). Pinned on the agent and on the knowledge source.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { z } from 'zod';
import { agentForm, knowledgeSourceForm } from '@objectstack/spec/ai';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';

import { boundObjectEdited, clearFieldsMissingFrom, fieldPickerRows } from './boundObjectRebind';
import { acceptedFieldTypesOf, fieldTypeAccepted } from './fieldTypeFilter';

const TICKET = {
  name: 'acme_ticket',
  label: 'Ticket',
  fields: {
    subject: { type: 'text', label: 'Ticket subject' },
    ai_summary: { type: 'markdown', label: 'Ticket AI summary' },
    opened_at: { type: 'datetime', label: 'Ticket opened at' },
    owner: { type: 'lookup', reference: 'sys_user', label: 'Ticket owner' },
    // A column the platform injects and hides: text, but never a write-back target.
    __search: { type: 'text', system: true, hidden: true, label: 'Ticket search index' },
  },
};
const TASK = {
  name: 'acme_task',
  label: 'Task',
  fields: {
    subject: { type: 'text', label: 'Task subject' },
    notes: { type: 'textarea', label: 'Task notes' },
    status: { type: 'select', label: 'Task status' },
  },
};
const OBJECTS: Record<string, unknown> = { [TASK.name]: TASK, [TICKET.name]: TICKET };

const STATE = vi.hoisted(() => ({
  agent: {} as Record<string, unknown>,
  source: {} as Record<string, unknown>,
}));

const ENTRY = {
  type: 'knowledge_source',
  name: 'knowledge_source',
  label: 'Knowledge Source',
  allowRuntimeCreate: true,
  form: knowledgeSourceForm,
  schema: z.toJSONSchema(getMetadataTypeSchema('knowledge_source')!, { unrepresentable: 'any' }),
};
const AGENT_ENTRY = {
  type: 'agent',
  name: 'agent',
  label: 'Agent',
  allowRuntimeCreate: true,
  form: agentForm,
  schema: z.toJSONSchema(getMetadataTypeSchema('agent')!, { unrepresentable: 'any' }),
};

const mockClient = {
  list: vi.fn(async (type: string) =>
    type === 'object' ? [{ name: TASK.name, label: TASK.label }, { name: TICKET.name, label: TICKET.label }] : [],
  ),
  listDrafts: vi.fn(async () => []),
  // Org-authored: the editor opens editable, with no Edit step.
  layered: vi.fn(async (type: string) => {
    const item = type === 'agent' ? STATE.agent : STATE.source;
    return { effective: item, org: item, provenance: 'org', editable: true };
  }),
  getDraft: vi.fn(async () => null),
  get: vi.fn(async (type: string, name: string) => (type === 'object' ? OBJECTS[name] ?? null : null)),
  references: vi.fn(async () => []),
  saveDraft: vi.fn(async () => ({})),
  save: vi.fn(async () => ({})),
  publish: vi.fn(async () => ({})),
};

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({ entries: [ENTRY, AGENT_ENTRY] }),
  };
});

vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response('null', { status: 404, headers: { 'content-type': 'application/json' } })),
);

import { MetadataResourceEditPage } from './ResourceEditPage';
import './register-builtins';
import { registerBuiltinDesigners } from './register-builtin-designers';
registerBuiltinDesigners();

afterEach(() => {
  cleanup();
  mockClient.get.mockClear();
  mockClient.saveDraft.mockClear();
  mockClient.save.mockClear();
});

const AGENT = { name: 'ticket_triage', label: 'Ticket Triage', instructions: 'Summarise the ticket.' };

function renderAgent(writeBack: Record<string, unknown>) {
  STATE.agent = { ...AGENT, writeBack };
  render(
    <MemoryRouter initialEntries={['/metadata/agent/ticket_triage']}>
      <MetadataResourceEditPage type="agent" name="ticket_triage" />
    </MemoryRouter>,
  );
}

function renderSource(source: Record<string, unknown>) {
  STATE.source = { name: 'task_notes', label: 'Task notes', source };
  render(
    <MemoryRouter initialEntries={['/metadata/knowledge_source/task_notes']}>
      <MetadataResourceEditPage type="knowledge_source" name="task_notes" />
    </MemoryRouter>,
  );
}

async function openListbox(name: RegExp) {
  const picker = await screen.findByRole('combobox', { name }, { timeout: 8000 });
  fireEvent.keyDown(picker, { key: 'ArrowDown' });
  return screen.findByRole('listbox', {}, { timeout: 8000 });
}

/** Pick an object in the form's `Object` picker: an edit by the author. */
async function rebindTo(label: string) {
  // The object row is the searchable list (objectstack#44757): its trigger opens on a click.
  fireEvent.click(await screen.findByRole('combobox', { name: /^Object/ }, { timeout: 8000 }));
  const listbox = await screen.findByRole('listbox', {}, { timeout: 8000 });
  fireEvent.click(within(listbox).getByText(label));
}

async function savedBody(): Promise<Record<string, any>> {
  // Past the live pass's debounce, so it cannot land after the Save.
  await new Promise((r) => setTimeout(r, 400));
  fireEvent.click(screen.getByTestId('resource-save'));
  const writes = () => [...mockClient.save.mock.calls, ...mockClient.saveDraft.mock.calls] as unknown as Array<[string, string, any]>;
  await waitFor(() => expect(writes().length).toBeGreaterThan(0), { timeout: 8000 });
  return writes().at(-1)![2];
}

const fieldTrigger = () => screen.getByRole('combobox', { name: /^Field/ });

describe('the declared accepted field types, read off the row (objectstack#41517)', () => {
  it('a row with none offers every field; a row with a set offers only its types, and a typeless field is not offered under a set', () => {
    expect(fieldTypeAccepted(acceptedFieldTypesOf({}), { type: 'datetime' })).toBe(true);
    expect(fieldTypeAccepted(acceptedFieldTypesOf(undefined), {})).toBe(true);
    const accepted = acceptedFieldTypesOf({ acceptedFieldTypes: ['text', 'markdown'] });
    expect(fieldTypeAccepted(accepted, { type: 'markdown' })).toBe(true);
    expect(fieldTypeAccepted(accepted, { type: 'lookup' })).toBe(false);
    expect(fieldTypeAccepted(accepted, {})).toBe(false);
  });
});

describe('MetadataResourceEditPage — the agent write-back Field picker lists only writable fields (objectstack#41697)', () => {
  it('offers the text and markdown fields of the write-back object, not its date or lookup fields, nor a hidden platform column', async () => {
    renderAgent({ object: 'acme_ticket', field: 'ai_summary' });
    await waitFor(() => expect(mockClient.get).toHaveBeenCalledWith('object', 'acme_ticket'), { timeout: 8000 });
    const listbox = await openListbox(/^Field/);
    expect(within(listbox).getByText('Ticket subject')).toBeInTheDocument();
    expect(within(listbox).getByText('Ticket AI summary')).toBeInTheDocument();
    expect(within(listbox).queryByText('Ticket opened at')).toBeNull();
    expect(within(listbox).queryByText('Ticket owner')).toBeNull();
    expect(within(listbox).queryByText('Ticket search index')).toBeNull();
  });

  it('a stored field of another type stays shown, marked, and is not offered as a choice beside the accepted ones', async () => {
    renderAgent({ object: 'acme_ticket', field: 'owner' });
    await waitFor(() => expect(mockClient.get).toHaveBeenCalledWith('object', 'acme_ticket'), { timeout: 8000 });
    const listbox = await openListbox(/^Field/);
    const marked = within(listbox).getByTestId('field-ref-type-not-accepted');
    expect(marked).toHaveTextContent('Ticket owner');
    expect(marked).toHaveTextContent('(type not accepted here)');
    expect(within(listbox).queryByText('Ticket opened at')).toBeNull();
  });
});

describe('MetadataResourceEditPage — a stored hidden platform column stays named (objectstack#41517)', () => {
  it('a stored field the picker does not offer keeps an item of its own, so the trigger names it', async () => {
    renderAgent({ object: 'acme_ticket', field: '__search' });
    await waitFor(() => expect(mockClient.get).toHaveBeenCalledWith('object', 'acme_ticket'), { timeout: 8000 });
    await waitFor(() => expect(fieldTrigger()).toHaveTextContent('Ticket search index'), { timeout: 8000 });
    const listbox = await openListbox(/^Field/);
    expect(within(listbox).getByTestId('field-ref-stored-not-offered')).toHaveTextContent('__search');
    expect(within(listbox).queryByText('(type not accepted here)')).toBeNull();
  });
});

describe('MetadataResourceEditPage — rebinding the object clears the fields it lacks (objectstack#41517)', () => {
  it('agent: a write-back field the new object lacks is cleared once its catalog loads', async () => {
    renderAgent({ object: 'acme_ticket', field: 'ai_summary' });
    await waitFor(() => expect(fieldTrigger()).toHaveTextContent('Ticket AI summary'), { timeout: 8000 });
    await rebindTo('Task');
    await waitFor(() => expect(mockClient.get).toHaveBeenCalledWith('object', 'acme_task'), { timeout: 8000 });
    // Cleared. #41535: the older single-field row is drawn only while it holds a
    // field, so clearing it takes the row away rather than leaving the stale name.
    await waitFor(() => expect(screen.queryByRole('combobox', { name: /^Field/ })).toBeNull(), { timeout: 8000 });
    expect(screen.queryByText('ai_summary')).toBeNull();
  });

  it('agent: a write-back field the new object also has stays', async () => {
    renderAgent({ object: 'acme_ticket', field: 'subject' });
    await waitFor(() => expect(fieldTrigger()).toHaveTextContent('Ticket subject'), { timeout: 8000 });
    await rebindTo('Task');
    await waitFor(() => expect(fieldTrigger()).toHaveTextContent('Task subject'), { timeout: 8000 });
    const body = await savedBody();
    expect(body.writeBack).toEqual({ object: 'acme_task', field: 'subject' });
  });

  it('CONTROL — never on load: a saved agent whose field its object lacks keeps it, shown as not in the object, and saves it', async () => {
    renderAgent({ object: 'acme_task', field: 'ai_summary' });
    await waitFor(() => expect(mockClient.get).toHaveBeenCalledWith('object', 'acme_task'), { timeout: 8000 });
    await waitFor(() => expect(fieldTrigger()).toHaveTextContent('ai_summary'), { timeout: 8000 });
    expect(fieldTrigger()).toHaveTextContent('(not in object)');
    fireEvent.change(await screen.findByDisplayValue('Ticket Triage'), { target: { value: 'Ticket Triage, edited' } });
    const body = await savedBody();
    expect(body).toMatchObject({ label: 'Ticket Triage, edited', writeBack: { object: 'acme_task', field: 'ai_summary' } });
  });

  it('knowledge source: content keeps the fields the new object has, and filter fields it has none of are removed', async () => {
    renderSource({ kind: 'object', object: 'acme_task', content: ['subject', 'notes'], metadataFields: ['status'] });
    await waitFor(() => expect(mockClient.get).toHaveBeenCalledWith('object', 'acme_task'), { timeout: 8000 });
    expect(await screen.findByText('Task status', {}, { timeout: 8000 })).toBeInTheDocument();
    // A knowledge source opens read-only; the header and the body both offer Edit.
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }, { timeout: 8000 }))[0]!);
    await rebindTo('Ticket');
    await waitFor(() => expect(mockClient.get).toHaveBeenCalledWith('object', 'acme_ticket'), { timeout: 8000 });
    await waitFor(() => expect(screen.getByText('Ticket subject')).toBeInTheDocument(), { timeout: 8000 });
    const body = await savedBody();
    expect(body.source).toMatchObject({ kind: 'object', object: 'acme_ticket', content: ['subject'] });
    expect(body.source).not.toHaveProperty('metadataFields');
  });
});

describe('the rebind rule, unit by unit (objectstack#41517)', () => {
  it('finds every field-picker row of the agent, the knowledge source and the page, by draft path', () => {
    // #41535: the `fields` repeater is read as a list of entries that each name a field.
    expect(fieldPickerRows(METADATA_FORM_REGISTRY.agent)).toEqual([
      { path: ['writeBack', 'fields'], multi: true },
      { path: ['writeBack', 'field'], multi: false },
    ]);
    expect(fieldPickerRows(METADATA_FORM_REGISTRY.knowledge_source)).toEqual(
      expect.arrayContaining([
        { path: ['source', 'content'], multi: true },
        { path: ['source', 'metadataFields'], multi: true },
        { path: ['source', 'documentBy'], multi: false },
        { path: ['source', 'expand', 'follow'], multi: true },
      ]),
    );
    expect(fieldPickerRows(METADATA_FORM_REGISTRY.page)).toEqual(
      expect.arrayContaining([{ path: ['interfaceConfig', 'columns'], multi: true }]),
    );
  });

  it('an edit that leaves the bound object as it was is not a rebind; one that changes or clears it is', () => {
    const form = METADATA_FORM_REGISTRY.agent;
    const a = { writeBack: { object: 'acme_ticket', field: 'ai_summary' } };
    expect(boundObjectEdited(a, { ...a, label: 'x' }, form)).toBeUndefined();
    expect(boundObjectEdited(a, { writeBack: { object: 'acme_task', field: 'ai_summary' } }, form)).toBe('acme_task');
    expect(boundObjectEdited(a, { writeBack: { field: 'ai_summary' } }, form)).toBeNull();
  });

  it('clears a single value and narrows a list to the catalog, and hands back the same draft when nothing is stale', () => {
    const rows = fieldPickerRows(METADATA_FORM_REGISTRY.knowledge_source);
    const draft = { name: 's', source: { object: 'acme_ticket', content: ['subject', 'notes'], metadataFields: ['status'], documentBy: 'parent' } };
    expect(clearFieldsMissingFrom(draft, rows, new Set(['subject', 'ai_summary']))).toEqual({
      name: 's',
      source: { object: 'acme_ticket', content: ['subject'] },
    });
    // A page's columns may hold column objects: each is judged by its `field` and kept as stored.
    const pageRows = fieldPickerRows(METADATA_FORM_REGISTRY.page);
    const page = { name: 'p', interfaceConfig: { source: 'acme_ticket', columns: [{ field: 'subject', width: 200 }, { field: 'notes' }, { label: 'no field' }] } };
    expect(clearFieldsMissingFrom(page, pageRows, new Set(['subject'])).interfaceConfig).toEqual({
      source: 'acme_ticket',
      columns: [{ field: 'subject', width: 200 }, { label: 'no field' }],
    });
    // #41535: an agent's write-back entries are judged by their `field`, each kept as stored (allowed values too).
    const agentRows = fieldPickerRows(METADATA_FORM_REGISTRY.agent);
    const agent = { name: 'a', writeBack: { object: 'acme_task', fields: [{ field: 'subject' }, { field: 'priority', allowedValues: ['high'] }] } };
    expect(clearFieldsMissingFrom(agent, agentRows, new Set(['priority'])).writeBack).toEqual({
      object: 'acme_task',
      fields: [{ field: 'priority', allowedValues: ['high'] }],
    });
    const fresh = { name: 's', source: { object: 'acme_ticket', content: ['subject'] } };
    expect(clearFieldsMissingFrom(fresh, rows, new Set(['subject']))).toBe(fresh);
  });
});
