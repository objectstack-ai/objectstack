// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#11788 — a `create_record` / `update_record` node's field values are
 * keyed by fields picked from the node's own target object, not typed blind.
 *
 * objectstack#44784 — on every record node, a map keyed by the target object's
 * fields (`fields` of create / update, `filter` of get / update / delete) says
 * "Field" where the other maps say "Key", and picks the field in the combo the
 * inspectors share, by label, with the API name beside it. The fields are read
 * through `useObjectFields`, the source the reference picker's `object-field`
 * kind already reads. A field the catalog does not list is still typeable, and
 * the VALUE cell keeps the slot's own dialect.
 *
 * objectstack#45137 — a `filter` offers the record's own `id`, which the served
 * fields do not hold, and `id` typed there stores `id` although the object is
 * served `organization_id`. A map of values to write never offers it.
 *
 * Both descriptor sources draw the map — the offline table, and the published
 * `configSchema` — so every case runs against both. An `http` node's headers
 * are the control. `update_record`'s own cases are in
 * `FlowNodeInspector.updateRecordTarget-27834.test.tsx`.
 */

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const stubs = vi.hoisted(() => ({ configSchemas: {} as Record<string, unknown> }));

vi.mock('../previews/useFlowNodePalette', () => ({
  useActionConfigSchemas: () => stubs.configSchemas,
  useFlowNodePalette: () => [],
}));
vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: (objectName?: string) => ({
    fields:
      objectName === 'ticket'
        ? [
            { name: 'status', label: 'Status', type: 'select', hidden: false },
            { name: 'owner', label: 'Owner', type: 'lookup', hidden: false },
            { name: 'organization_id', label: 'Organization', type: 'lookup', hidden: true, system: true },
          ]
        : // An identity object, which declares its `id`.
          objectName === 'sys_team'
          ? [
              { name: 'name', label: 'Name', type: 'text', hidden: false },
              { name: 'organization_id', label: 'Organization', type: 'lookup', hidden: true, system: true },
              { name: 'id', label: 'Team ID', type: 'text', hidden: false },
            ]
          : [],
    loading: false,
    error: null,
  }),
}));

import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { t } from '../i18n';
import { FlowNodeInspector } from './FlowNodeInspector';
import type { MetadataSelection } from '../preview-registry';

await loadStudioCatalogue('zh');

const CRUD_SCHEMAS = {
  create_record: {
    type: 'object',
    properties: {
      objectName: { type: 'string', title: 'Object', xRef: { kind: 'object' } },
      fields: { type: 'object', additionalProperties: true, title: 'Field values', description: 'FIXTURE fields' },
      outputVariable: { type: 'string', title: 'Output variable' },
    },
    required: ['objectName'],
  },
  update_record: {
    type: 'object',
    properties: {
      objectName: { type: 'string', title: 'Object', xRef: { kind: 'object' } },
      filter: { type: 'object', additionalProperties: true, title: 'Filter', description: 'FIXTURE filter' },
      fields: { type: 'object', additionalProperties: true, title: 'Field values', description: 'FIXTURE fields' },
      multi: { type: 'boolean', title: 'Update every matching record' },
    },
    required: ['objectName'],
  },
  get_record: {
    type: 'object',
    properties: {
      objectName: { type: 'string', title: 'Object', xRef: { kind: 'object' } },
      filter: { type: 'object', additionalProperties: true, title: 'Filter', description: 'FIXTURE filter' },
    },
    required: ['objectName'],
  },
};

const META_PREFIX = '/api/v1/meta/';
const routeOf = (url: string) => url.split('?')[0];
let calls: string[] = [];

beforeEach(() => {
  stubs.configSchemas = {};
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input && typeof input === 'object' && 'url' in input ? (input as { url: unknown }).url : input);
      calls.push(url);
      const route = routeOf(url);
      if (!route.startsWith(META_PREFIX)) return { ok: false, status: 404, headers: new Headers(), json: async () => ({}) };
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ type: route.slice(META_PREFIX.length), items: [] }) };
    }),
  );
});

afterEach(() => {
  expect(calls.filter((url) => !routeOf(url).startsWith(META_PREFIX))).toEqual([]);
  cleanup();
  vi.unstubAllGlobals();
});

type Source = 'offline' | 'engine';
type Node = { id: string; type: string; label: string; config: Record<string, unknown> };

function mount(source: Source, initial: Node) {
  stubs.configSchemas = source === 'engine' ? CRUD_SCHEMAS : {};
  let current: Node = initial;
  function Host() {
    const [draft, setDraft] = React.useState<{ nodes: Node[]; edges: unknown[] }>({ nodes: [initial], edges: [] });
    return (
      <FlowNodeInspector
        type="flow"
        name="close_ticket"
        draft={draft}
        selection={{ kind: 'node', id: initial.id } as MetadataSelection}
        onPatch={(patch) => {
          setDraft((d) => {
            const next = { ...d, ...(patch as Partial<typeof d>) };
            current = next.nodes[0];
            return next;
          });
        }}
        onClearSelection={vi.fn()}
        readOnly={false}
        locale="en-US"
      />
    );
  }
  render(<Host />);
  return { config: () => current.config };
}

/** The labelled block of one key-value field (its label's parent). */
const block = (label: string) => screen.getByText(label).parentElement as HTMLElement;

const add = (map: HTMLElement) => fireEvent.click(within(map).getByRole('button', { name: 'Add entry' }));
const SOURCES: Source[] = ['offline', 'engine'];

const FIELD_MAPS = [
  { type: 'create_record', label: 'Field values', path: 'fields' },
  { type: 'update_record', label: 'Field values', path: 'fields' },
  { type: 'update_record', label: 'Filter', path: 'filter' },
  { type: 'get_record', label: 'Filter', path: 'filter' },
  { type: 'delete_record', label: 'Filter', path: 'filter' },
];

describe('objectstack#44784 — a record node picks a field, not a key', () => {
  for (const source of SOURCES) {
    it.each(FIELD_MAPS)(`${source}: $type $label — the field combo lists label and API name and stores the name`, ({ type, label, path }) => {
      const { config } = mount(source, { id: 'write', type, label: 'Write', config: { objectName: 'ticket' } });
      const map = block(label);
      add(map);
      expect(within(map).queryByPlaceholderText('Key')).toBeNull();
      const key = within(map).getByRole('combobox', { name: 'Field' });
      expect(key).toHaveTextContent('Field');
      fireEvent.click(key);
      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
        ...(path === 'filter' ? ['Record ID id'] : []),
        'Status status',
        'Owner owner',
        'Organization organization_id',
      ]);
      fireEvent.click(screen.getByRole('option', { name: /Status/ }));
      expect(within(map).getByText('Fields of “ticket”.')).toBeInTheDocument();
      const val = within(map).getByPlaceholderText('Value');
      fireEvent.change(val, { target: { value: 'done' } });
      fireEvent.blur(val);
      expect(config()[path]).toEqual({ status: 'done' });
      // The value cell keeps the slot's own dialect: the text / CEL toggle.
      expect(within(map).getByRole('button', { name: 'Write as a formula' })).toBeInTheDocument();
    });

    it(`${source}: a value with no field, and a repeated field, say so in field words on the marked combo`, () => {
      mount(source, { id: 'write', type: 'create_record', label: 'Write', config: { objectName: 'ticket', fields: { status: 'done' } } });
      const map = block('Field values');
      add(map);
      const val = within(map).getAllByPlaceholderText('Value')[1]!;
      fireEvent.change(val, { target: { value: 'open' } });
      fireEvent.blur(val);
      const second = () => within(map).getAllByRole('combobox', { name: 'Field' })[1]!;
      expect(within(map).getByRole('alert')).toHaveTextContent(t('engine.inspector.fieldMap.missingField'));
      expect(second()).toHaveAttribute('aria-invalid', 'true');
      expect(second()).toHaveAttribute('aria-describedby', within(map).getByRole('alert').id);
      fireEvent.click(second());
      fireEvent.click(screen.getByRole('option', { name: /Status/ }));
      expect(within(map).getByRole('alert')).toHaveTextContent(t('engine.inspector.fieldMap.duplicateField'));
    });

    it(`${source}: with no object chosen the field is a plain box and says why`, () => {
      mount(source, { id: 'write', type: 'create_record', label: 'Write', config: {} });
      const map = block('Field values');
      add(map);
      expect(within(map).getByPlaceholderText('Field').tagName).toBe('INPUT');
      expect(within(map).getByText('Choose the Object above to list its fields.')).toBeInTheDocument();
    });
  }

  for (const source of SOURCES) {
    it.each(FIELD_MAPS.filter((m) => m.path === 'filter'))(
      `${source}: $type filter — id typed and Enter stores id, not organization_id`,
      async ({ type }) => {
        const user = userEvent.setup();
        const { config } = mount(source, { id: 'write', type, label: 'Write', config: { objectName: 'ticket' } });
        const map = block('Filter');
        add(map);
        await user.click(within(map).getByRole('combobox', { name: 'Field' }));
        await user.keyboard('id');
        expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Record ID id', 'Organization organization_id']);
        await user.keyboard('{Enter}');
        expect(within(map).getByRole('combobox', { name: 'Field' })).toHaveTextContent(/^Record ID$/);
        const val = within(map).getByPlaceholderText('Value');
        fireEvent.change(val, { target: { value: 'rec_1' } });
        fireEvent.blur(val);
        expect(config().filter).toEqual({ id: 'rec_1' });
      },
    );
  }

  it.each(FIELD_MAPS)('$type $label — an object that declares its id: one Record ID in a filter, none in a value map', ({ type, label, path }) => {
    mount('offline', { id: 'write', type, label: 'Write', config: { objectName: 'sys_team' } });
    const map = block(label);
    add(map);
    fireEvent.click(within(map).getByRole('combobox', { name: 'Field' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      ...(path === 'filter' ? ['Record ID id'] : []),
      'Name name',
      'Organization organization_id',
    ]);
  });

  it.each(
    FIELD_MAPS.filter((m) => m.path === 'fields').flatMap((m) => ['id', 'team id'].map((typed) => ({ ...m, typed }))),
  )('$type $label — a declared id typed in full ($typed) and Enter stores id, though the list does not offer it', async ({ type, label, typed }) => {
    const user = userEvent.setup();
    const { config } = mount('offline', { id: 'write', type, label: 'Write', config: { objectName: 'sys_team' } });
    const map = block(label);
    add(map);
    await user.click(within(map).getByRole('combobox', { name: 'Field' }));
    await user.keyboard(`${typed}{Enter}`);
    const val = within(map).getByPlaceholderText('Value');
    fireEvent.change(val, { target: { value: 'team_1' } });
    fireEvent.blur(val);
    expect(config().fields).toEqual({ id: 'team_1' });
  });

  it('a filter with no object chosen is still a plain box', () => {
    mount('offline', { id: 'write', type: 'get_record', label: 'Write', config: {} });
    const map = block('Filter');
    add(map);
    expect(within(map).getByPlaceholderText('Field').tagName).toBe('INPUT');
  });

  it("control: an http node's headers still read Key and Value", () => {
    mount('offline', { id: 'write', type: 'http', label: 'Write', config: { url: 'https://example.com' } });
    const map = block('Headers');
    add(map);
    expect(within(map).getByPlaceholderText('Key').tagName).toBe('INPUT');
    expect(within(map).getByPlaceholderText('Value')).toBeInTheDocument();
  });

  it('zh-CN: the box reads 字段, the id 记录 ID', () => {
    expect(t('engine.inspector.fieldMap.field', 'zh-CN')).toBe('字段');
    expect(t('engine.inspector.fieldMap.recordId', 'zh-CN')).toBe('记录 ID');
  });
});
