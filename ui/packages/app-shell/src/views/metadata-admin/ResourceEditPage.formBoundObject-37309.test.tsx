// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37309 — the metadata editor binds its field pickers to the
 * object the type's FORM declares, so a knowledge source's pickers offer the
 * fields of its `source.object`.
 *
 * `field-multi` reads no `dependsOn`: it draws the one catalog the editor
 * binds, and the editor found that object on a fixed list of draft paths
 * (`interfaceConfig.source`, `data.object`, `object`, `objectName`). A
 * knowledge source keeps its object at `source.object`, which was on no list,
 * so its content and filter pickers offered nothing. The editor now also reads
 * the path the form declares: the catalog row's `dependsOn` under the
 * composites it sits in.
 *
 * Two layers: the derivation over every form the spec registers (the paths it
 * answers agree with the fixed list where the list already answered), and the
 * real `MetadataResourceEditPage` mounting a knowledge source, read off its
 * catalog request and the field labels its picker draws.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/formula';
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

import { declaredBoundObjectPath, objectNameAt } from './formBoundObject';

const TASK = {
  name: 'acme_task',
  label: 'Task',
  fields: { title: { type: 'text', label: 'Task title' }, notes: { type: 'textarea', label: 'Task notes' }, status: { type: 'text', label: 'Task status' } },
};

/** A second object, for an agent whose write-back target names it (objectstack#41506). */
const TICKET = {
  name: 'acme_ticket',
  label: 'Ticket',
  fields: { subject: { type: 'text', label: 'Ticket subject' }, ai_summary: { type: 'markdown', label: 'Ticket AI summary' } },
};
const OBJECTS: Record<string, unknown> = { [TASK.name]: TASK, [TICKET.name]: TICKET };

const SOURCE = vi.hoisted(() => ({
  item: {
    name: 'task_notes',
    label: 'Task notes',
    source: { kind: 'object', object: 'acme_task', content: ['title', 'notes'], metadataFields: ['status'] },
  } as Record<string, unknown>,
  /** A source authored in Studio: an org layer and no code layer, so the editor may write it. */
  orgAuthored: false,
  /** The agent the editor loads (objectstack#41506). */
  agent: {
    name: 'ticket_triage',
    label: 'Ticket Triage',
    instructions: 'Summarise the ticket.',
    writeBack: { object: 'acme_ticket', field: 'ai_summary' },
  } as Record<string, unknown>,
}));

/** The server's `/meta/types` row for `knowledge_source`: the served form and the served schema. */
const ENTRY = {
  type: 'knowledge_source',
  name: 'knowledge_source',
  label: 'Knowledge Source',
  allowRuntimeCreate: true,
  form: knowledgeSourceForm,
  schema: z.toJSONSchema(getMetadataTypeSchema('knowledge_source')!, { unrepresentable: 'any' }),
};

/** The server's `/meta/types` row for `agent` (objectstack#41506). */
const AGENT_ENTRY = {
  type: 'agent',
  name: 'agent',
  label: 'Agent',
  allowRuntimeCreate: true,
  form: agentForm,
  schema: z.toJSONSchema(getMetadataTypeSchema('agent')!, { unrepresentable: 'any' }),
};

const mockClient = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async (type: string) => {
    const item = type === 'agent' ? SOURCE.agent : SOURCE.item;
    return SOURCE.orgAuthored
      ? { effective: item, org: item, provenance: 'org', editable: true }
      : { effective: item, code: item, editable: true };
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

describe('the object a form\'s field pickers are bound to, as the form declares it (objectstack#37309)', () => {
  it('a knowledge source declares `source.object`; the pack, the page and the view declare what the fixed list already read', () => {
    expect(declaredBoundObjectPath(METADATA_FORM_REGISTRY.knowledge_source)).toBe('source.object');
    expect(declaredBoundObjectPath(METADATA_FORM_REGISTRY.ai_context)).toBe('object');
    expect(declaredBoundObjectPath(METADATA_FORM_REGISTRY.page)).toBe('interfaceConfig.source');
    expect(declaredBoundObjectPath(METADATA_FORM_REGISTRY.view)).toBe('data.object');
  });

  it('a repeater\'s rows are not walked: their `dependsOn` names a key of each row', () => {
    const form = { sections: [{ fields: [{ field: 'rows', type: 'repeater', fields: [{ field: 'f', widget: 'field-ref', dependsOn: 'object' }] }] }] };
    expect(declaredBoundObjectPath(form)).toBeUndefined();
    expect(declaredBoundObjectPath(undefined)).toBeUndefined();
  });

  it('reads only a non-empty string at the path', () => {
    expect(objectNameAt({ source: { object: 'acme_task' } }, 'source.object')).toBe('acme_task');
    expect(objectNameAt({ source: { object: '' } }, 'source.object')).toBeUndefined();
    expect(objectNameAt({ source: 'acme_task' }, 'source.object')).toBeUndefined();
    expect(objectNameAt({ source: { object: 'acme_task' } }, undefined)).toBeUndefined();
  });
});

describe('MetadataResourceEditPage — a knowledge source\'s field pickers offer its object\'s fields (objectstack#37309)', () => {
  it('reads the catalog of `source.object`, and the content picker draws that object\'s field labels', async () => {
    render(
      <MemoryRouter initialEntries={['/metadata/knowledge_source/task_notes']}>
        <MetadataResourceEditPage type="knowledge_source" name="task_notes" />
      </MemoryRouter>,
    );
    await waitFor(() => expect(mockClient.get).toHaveBeenCalledWith('object', 'acme_task'), { timeout: 8000 });
    // The labels are the catalog's, so they show only once the catalog is bound to the right object.
    expect(await screen.findByText('Task title', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByText('Task status')).toBeInTheDocument();
  });

  it('CONTROL: a source with no object yet reads no catalog', async () => {
    const before = SOURCE.item;
    SOURCE.item = { name: 'task_notes', label: 'Task notes', source: { kind: 'object', content: ['title'] } };
    try {
      render(
        <MemoryRouter initialEntries={['/metadata/knowledge_source/task_notes']}>
          <MetadataResourceEditPage type="knowledge_source" name="task_notes" />
        </MemoryRouter>,
      );
      expect((await screen.findAllByText('title', {}, { timeout: 8000 })).length).toBeGreaterThan(0);
      expect(mockClient.get.mock.calls.filter(([type]) => type === 'object')).toEqual([]);
    } finally {
      SOURCE.item = before;
    }
  });
});

describe('MetadataResourceEditPage — what a knowledge source\'s form controls save (objectstack#37309)', () => {
  it('an edit typed into the label and passage-length controls is the body the Save writes, the rest as it was', async () => {
    const before = SOURCE.item;
    SOURCE.item = {
      name: 'task_notes',
      label: 'Task notes',
      source: { kind: 'object', object: 'acme_task', content: ['title', 'notes'], metadataFields: ['status'], split: { strategy: 'recursive' } },
    };
    SOURCE.orgAuthored = true;
    try {
      render(
        <MemoryRouter initialEntries={['/metadata/knowledge_source/task_notes']}>
          <MetadataResourceEditPage type="knowledge_source" name="task_notes" />
        </MemoryRouter>,
      );
      // The header and the read-only body both offer Edit; either enters editing.
      fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }, { timeout: 8000 }))[0]!);
      const label = (await screen.findByDisplayValue('Task notes', {}, { timeout: 8000 })) as HTMLInputElement;
      fireEvent.change(label, { target: { value: 'Task notes, edited' } });
      fireEvent.change(screen.getByLabelText(/Longest passage/), { target: { value: '400' } });
      // Past the live pass's debounce, so it cannot land after the Save.
      await new Promise((r) => setTimeout(r, 400));
      fireEvent.click(screen.getByTestId('resource-save'));
      const writes = () => [...mockClient.save.mock.calls, ...mockClient.saveDraft.mock.calls] as unknown as Array<[string, string, any]>;
      await waitFor(() => expect(writes().length).toBeGreaterThan(0), { timeout: 8000 });
      const [type, name, body] = writes().at(-1)!;
      expect([type, name]).toEqual(['knowledge_source', 'task_notes']);
      expect(body).toMatchObject({
        name: 'task_notes',
        label: 'Task notes, edited',
        source: { kind: 'object', object: 'acme_task', content: ['title', 'notes'], metadataFields: ['status'], split: { strategy: 'recursive', maxChars: 400 } },
      });
    } finally {
      SOURCE.item = before;
      SOURCE.orgAuthored = false;
    }
  });
});

/**
 * objectstack#41506 — an agent's write-back Field picker offered only 「— 无 —」:
 * the form declared `writeBack` as a bare composite, so no catalog row named an
 * object and the editor bound none. The form now declares the `field` row's
 * `dependsOn: 'object'` inside the composite, which binds `writeBack.object`.
 */
describe('MetadataResourceEditPage — an agent\'s write-back Field picker offers its object\'s fields (objectstack#41506)', () => {
  it('the agent form declares `writeBack.object`', () => {
    expect(declaredBoundObjectPath(METADATA_FORM_REGISTRY.agent)).toBe('writeBack.object');
    expect(declaredBoundObjectPath(agentForm)).toBe('writeBack.object');
  });

  it('reads the catalog of `writeBack.object`, and the Field picker lists that object\'s fields; a pick is the body the Save writes', async () => {
    SOURCE.orgAuthored = true;
    try {
      render(
        <MemoryRouter initialEntries={['/metadata/agent/ticket_triage']}>
          <MetadataResourceEditPage type="agent" name="ticket_triage" />
        </MemoryRouter>,
      );
      await waitFor(() => expect(mockClient.get).toHaveBeenCalledWith('object', 'acme_ticket'), { timeout: 8000 });
      // An org-authored agent opens editable: the form is on screen with no Edit step.
      const picker = await screen.findByRole('combobox', { name: /^Field/ }, { timeout: 8000 });
      fireEvent.keyDown(picker, { key: 'ArrowDown' });
      const listbox = await screen.findByRole('listbox', {}, { timeout: 8000 });
      // The labels are the catalog's, so they show only once it is bound to the write-back object.
      expect(within(listbox).getByText('Ticket subject')).toBeInTheDocument();
      expect(within(listbox).getByText('Ticket AI summary')).toBeInTheDocument();
      fireEvent.click(within(listbox).getByText('Ticket subject'));
      // Past the live pass's debounce, so it cannot land after the Save.
      await new Promise((r) => setTimeout(r, 400));
      fireEvent.click(screen.getByTestId('resource-save'));
      const writes = () => [...mockClient.save.mock.calls, ...mockClient.saveDraft.mock.calls] as unknown as Array<[string, string, any]>;
      await waitFor(() => expect(writes().length).toBeGreaterThan(0), { timeout: 8000 });
      const [type, name, body] = writes().at(-1)!;
      expect([type, name]).toEqual(['agent', 'ticket_triage']);
      expect(body).toMatchObject({ name: 'ticket_triage', writeBack: { object: 'acme_ticket', field: 'subject' } });
    } finally {
      SOURCE.orgAuthored = false;
    }
  });

  it('CONTROL: an agent with no write-back target reads no catalog', async () => {
    const before = SOURCE.agent;
    SOURCE.agent = { name: 'ticket_triage', label: 'Ticket Triage', instructions: 'Summarise the ticket.' };
    try {
      render(
        <MemoryRouter initialEntries={['/metadata/agent/ticket_triage']}>
          <MetadataResourceEditPage type="agent" name="ticket_triage" />
        </MemoryRouter>,
      );
      expect((await screen.findAllByText('Ticket Triage', {}, { timeout: 8000 })).length).toBeGreaterThan(0);
      expect(mockClient.get.mock.calls.filter(([type]) => type === 'object')).toEqual([]);
    } finally {
      SOURCE.agent = before;
    }
  });
});
