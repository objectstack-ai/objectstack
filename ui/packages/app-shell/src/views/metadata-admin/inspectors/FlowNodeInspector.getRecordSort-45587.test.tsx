// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45587 — a `get_record` node's order is edited as rows: a field of
 * the node's own object, and a direction. The rows are the spec's own sort
 * entries, an emptied list leaves no key (the contract refuses `[]`), and a row
 * with no direction stores none (the contract reads it as ascending).
 *
 * Both descriptor sources draw it, the offline table and the published
 * `configSchema`, so every case runs against both. The published half is a
 * copy of the descriptor's `sort` (`crud-nodes.ts`, service-automation), which
 * this workspace does not install.
 */

// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { GetRecordConfigSchema } from '@objectstack/spec/automation';

const stubs = vi.hoisted(() => ({ configSchemas: {} as Record<string, unknown> }));

vi.mock('../previews/useFlowNodePalette', () => ({
  useActionConfigSchemas: () => stubs.configSchemas,
  useFlowNodePalette: () => [],
}));
vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: (objectName?: string) => ({
    fields:
      objectName === 'quote_line'
        ? [
            { name: 'line_no', label: 'Line number', type: 'number', hidden: false },
            { name: 'title', label: 'Title', type: 'text', hidden: false },
          ]
        : [],
    loading: false,
    error: null,
  }),
}));

import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { FlowNodeInspector } from './FlowNodeInspector';
import type { MetadataSelection } from '../preview-registry';
import type { SupportedLocale } from '../i18n';

await loadStudioCatalogue('zh');

const PUBLISHED = {
  get_record: {
    type: 'object',
    properties: {
      objectName: { type: 'string', title: 'Object', xRef: { kind: 'object' } },
      sort: {
        type: 'array', minItems: 1, title: 'Sort', description: 'FIXTURE sort',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string', title: 'Field', xRef: { kind: 'object-field', objectSource: 'objectName' } },
            order: { type: 'string', enum: ['asc', 'desc'], title: 'Direction' },
          },
          required: ['field'],
        },
      },
    },
    required: ['objectName'],
  },
};

beforeEach(() => {
  stubs.configSchemas = {};
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ items: [] }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Config = Record<string, unknown>;

function mount(source: 'offline' | 'engine', sort?: unknown, locale: SupportedLocale = 'en-US') {
  stubs.configSchemas = source === 'engine' ? PUBLISHED : {};
  const initial = {
    id: 'lines', type: 'get_record', label: 'Lines',
    config: { objectName: 'quote_line', ...(sort === undefined ? {} : { sort }) } as Config,
  };
  let current = initial;
  function Host() {
    const [draft, setDraft] = React.useState({ nodes: [initial], edges: [] as unknown[] });
    return (
      <FlowNodeInspector
        type="flow"
        name="print_quote"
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
        locale={locale}
      />
    );
  }
  const { container } = render(<Host />);
  return { container, config: () => current.config };
}

/** The field box of a row: the reference combobox, read by the value it holds. */
const setField = (from: string, to: string) => {
  const box = screen.getByDisplayValue(from);
  fireEvent.change(box, { target: { value: to } });
  fireEvent.blur(box);
};
/** The block the sort list is drawn in. */
const sortBlock = (label = 'Sort') => {
  let el = screen.getByText(label) as HTMLElement;
  while (el.parentElement && !el.querySelector('button')) el = el.parentElement;
  return el;
};

describe.each(['offline', 'engine'] as const)('objectstack#45587 — the get_record sort rows (%s form)', (source) => {
  it('a stored order draws its field and direction, and an edit writes the entries back', () => {
    const { config } = mount(source, [{ field: 'line_no', order: 'desc' }, { field: 'title', order: 'asc' }]);
    expect(screen.getByText('Desc')).toBeInTheDocument();
    expect(screen.getByText('Asc')).toBeInTheDocument();
    setField('line_no', 'title');
    expect(config().sort).toEqual([{ field: 'title', order: 'desc' }, { field: 'title', order: 'asc' }]);
    expect(GetRecordConfigSchema.safeParse(config()).success).toBe(true);
  });

  it('the field suggestions are the fields of the object the node reads', () => {
    const { container } = mount(source, [{ field: 'line_no', order: 'asc' }]);
    const offered = Array.from(container.querySelectorAll('datalist option')).map((o) => o.getAttribute('value'));
    expect(offered).toEqual(expect.arrayContaining(['line_no', 'title']));
  });

  it('a row with no direction stores none, and the contract reads it as ascending', () => {
    const { config } = mount(source, [{ field: 'line_no' }]);
    setField('line_no', 'title');
    expect(config().sort).toEqual([{ field: 'title' }]);
    expect(GetRecordConfigSchema.parse(config()).sort).toEqual([{ field: 'title', order: 'asc' }]);
  });

  it('removing the last row leaves no `sort` key value for the contract to refuse', () => {
    const { config } = mount(source, [{ field: 'line_no', order: 'asc' }]);
    const remove = Array.from(sortBlock().querySelectorAll('button')).find((b) => /remove/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))!;
    fireEvent.click(remove);
    expect(config().sort).toBeUndefined();
    expect(GetRecordConfigSchema.safeParse(JSON.parse(JSON.stringify(config()))).success).toBe(true);
  });

  it('reads in the zh designer', () => {
    mount(source, [{ field: 'line_no', order: 'desc' }], 'zh-CN');
    expect(screen.getByText('排序')).toBeInTheDocument();
    expect(screen.getByText('方向')).toBeInTheDocument();
    expect(screen.getByText('降序')).toBeInTheDocument();
  });
});
