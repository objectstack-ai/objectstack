// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41504 — a repeater row renders against ITS OWN union member.
 *
 * The repeater resolved a union item schema against the first row only and
 * drew every row from that one member, so a mixed app navigation menu (object
 * / page / url … entries) showed the first entry's inputs on every row. Pinned
 * here, on the card layout a `type: 'repeater'` row gets with no enumerated
 * sub-fields (the app form's `navigation`):
 *
 *  1. two rows on two members each show only their own member's inputs, and
 *     the discriminator's control offers every member;
 *  2. a sub-field's `visibleWhen` is judged against its own row;
 *  3. a derived sub-field, and what it nests, shows no schema `.describe()`
 *     prose as help;
 *  4. an unset optional object sub-field draws no required marker for the
 *     sub-fields it requires;
 *  5. moving a filled row to another member keeps only the keys the new
 *     member declares, so a closed member accepts the row;
 *  6. the discriminator is the first input of a union row.
 *
 * objectstack#41738 extends 3. to EVERY repeater row: a row whose sub-fields
 * the form enumerates showed the schema's `.describe()` prose under each input
 * that declared no help of its own, and under everything it nests. Pinned on
 * synthetic rows (card and grid layout), then on every enumerated repeater of
 * every registered metadata form, drawn against the schema the server serves.
 */

import { useState } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { z } from 'zod';
import { NavigationItemSchema } from '@objectstack/spec/ui';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { SchemaForm } from './SchemaForm';
import { tFormat } from './i18n';
// The form reaches these behind dynamic imports (the tool-binding widget, the
// CEL condition builder and its return-type inference); paid here at
// collection, never inside a case's clock.
import '@objectstack/metadata-core';
import '@objectstack/lint';
import '@objectstack/formula/formula-return';

afterEach(cleanup);

const DEV_PROSE = 'Resolved through translateApp at the /meta boundary';
const NESTED_PROSE = 'Binds one same-origin API endpoint';

const navItems = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'type', 'objectName'],
      properties: {
        id: { type: 'string', title: 'ID' },
        type: { type: 'string', const: 'object', title: 'Type' },
        objectName: { type: 'string', title: 'Object' },
        recordMode: {
          type: 'string',
          enum: ['view', 'edit'],
          title: 'Record Mode',
          visibleWhen: "data.recordId != ''",
        },
        recordId: { type: 'string', title: 'Record ID' },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'type', 'url'],
      properties: {
        id: { type: 'string', title: 'ID' },
        type: { type: 'string', const: 'url', title: 'Type' },
        url: { type: 'string', title: 'URL', description: DEV_PROSE },
        target: { type: 'string', enum: ['_self', '_blank'], title: 'Target' },
        dataSource: {
          type: 'object',
          title: 'Data Source',
          required: ['provider', 'read'],
          properties: {
            provider: { type: 'string', title: 'Provider', description: NESTED_PROSE },
            read: {
              type: 'object',
              title: 'Read',
              required: ['url'],
              properties: { url: { type: 'string', title: 'Read URL' } },
            },
          },
        },
      },
    },
  ],
};

const schema = {
  type: 'object',
  properties: { navigation: { type: 'array', items: navItems } },
};

const form = {
  sections: [{ label: 'Navigation', fields: [{ field: 'navigation', type: 'repeater' }] }],
} as never;

function Harness({
  initial,
  formSchema = schema,
  onValue,
}: {
  initial: Array<Record<string, unknown>>;
  formSchema?: Record<string, unknown>;
  onValue?: (v: Record<string, unknown>) => void;
}) {
  const [val, setVal] = useState<Record<string, unknown>>({ navigation: initial });
  return (
    <SchemaForm
      schema={formSchema as never}
      form={form}
      value={val}
      onChange={(v) => { setVal(v); onValue?.(v); }}
    />
  );
}

/**
 * The page and group members of an app navigation entry as `GET /meta/types`
 * serves them: closed objects, `type` pinned per member, `id` / `label` shared.
 */
const pageGroupSchema = {
  type: 'object',
  properties: {
    navigation: {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'type', 'pageName'],
            properties: {
              id: { type: 'string', title: 'ID' },
              label: { type: 'string', title: 'Label' },
              type: { type: 'string', const: 'page', title: 'Type' },
              pageName: { type: 'string', title: 'Page Name' },
              params: { type: 'object', title: 'Params', additionalProperties: {} },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'type', 'children'],
            properties: {
              id: { type: 'string', title: 'ID' },
              label: { type: 'string', title: 'Label' },
              type: { type: 'string', const: 'group', title: 'Type' },
              expanded: { type: 'boolean', title: 'Expanded', default: true },
              children: { type: 'array', title: 'Children', items: { type: 'object' } },
            },
          },
        ],
      },
    },
  },
};

/** Pick `option` in the row's discriminator select (a Radix combobox). */
function pickKind(row: HTMLElement, option: string) {
  const trigger = within(row).getByRole('combobox', { name: /^Type/ });
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const listbox = screen.getByRole('listbox');
  fireEvent.click(within(listbox).getByRole('option', { name: option }));
}

/** Open card row `n` (1-based) and return its body. */
function openRow(n: number): HTMLElement {
  const toggle = screen.getByRole('button', { name: new RegExp(`^#${n}\\b`) });
  fireEvent.click(toggle);
  return toggle.closest('div.rounded-md') as HTMLElement;
}

const labels = (el: HTMLElement) =>
  Array.from(el.querySelectorAll('label')).map((l) => l.textContent?.replace('*', '').trim());

describe('repeater rows resolve their own union member (objectstack#41504)', () => {
  it('row 0 on member A and row 1 on member B each show only their own inputs', () => {
    render(
      <Harness
        initial={[
          { id: 'accounts', type: 'object', objectName: 'account' },
          { id: 'docs', type: 'url', url: 'https://example.com' },
        ]}
      />,
    );
    const first = labels(openRow(1));
    expect(first).toEqual(expect.arrayContaining(['ID', 'Type', 'Object']));
    expect(first).not.toContain('URL');
    expect(first).not.toContain('Data Source');

    const second = labels(openRow(2));
    expect(second).toEqual(expect.arrayContaining(['ID', 'Type', 'URL', 'Data Source']));
    expect(second).not.toContain('Object');
    expect(second).not.toContain('Record ID');
  });

  it('a new, empty row renders the first member', () => {
    render(<Harness initial={[{ id: 'docs', type: 'url', url: '/x' }]} />);
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    const body = screen.getByRole('button', { name: /^#2\b/ }).closest('div.rounded-md') as HTMLElement;
    expect(labels(body)).toEqual(expect.arrayContaining(['ID', 'Type', 'Object']));
    expect(labels(body)).not.toContain('URL');
  });

  it("evaluates a sub-field's visibleWhen against its own row", () => {
    render(
      <Harness
        initial={[
          { id: 'a', type: 'object', objectName: 'account', recordId: 'r1' },
          { id: 'b', type: 'object', objectName: 'account', recordId: '' },
        ]}
      />,
    );
    expect(labels(openRow(1))).toContain('Record Mode');
    expect(labels(openRow(2))).not.toContain('Record Mode');
  });

  it('shows no schema .describe() prose as help on a derived row sub-field', () => {
    render(<Harness initial={[{ id: 'docs', type: 'url', url: '/x' }]} />);
    openRow(1);
    expect(screen.queryByText(DEV_PROSE)).toBeNull();
    // Nor does a sub-field of an object sub-field (the nested Data Source form).
    expect(screen.getByText('Provider')).toBeInTheDocument();
    expect(screen.queryByText(NESTED_PROSE)).toBeNull();
  });

  it("offers a link row's target by name, never as `_self` / `_blank` (objectstack#39768)", () => {
    render(<Harness initial={[{ id: 'docs', type: 'url', url: '/x', target: '_blank' }]} />);
    const trigger = within(openRow(1)).getByRole('combobox', { name: /^Target/ });
    expect(trigger).toHaveTextContent('New tab');
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const names = within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
    expect(names).toEqual(expect.arrayContaining(['Same tab', 'New tab']));
    expect(names.join(' ')).not.toMatch(/_self|_blank/);
  });

  it('an unset optional object sub-field draws no required markers; a required row key does', () => {
    render(<Harness initial={[{ id: 'docs', type: 'url', url: '/x' }]} />);
    const body = openRow(1);
    const group = within(body).getByRole('group', { name: /Data Source/ });
    expect(group.querySelectorAll('[data-required-marker="true"]').length).toBe(0);
    // The row's own required keys keep their marker (required, no default).
    const urlLabel = Array.from(body.querySelectorAll('label')).find((l) => l.textContent?.startsWith('URL'));
    expect(urlLabel?.querySelector('[data-required-marker="true"]')).not.toBeNull();
  });

  it('a filled optional object sub-field draws its required markers again', () => {
    render(<Harness initial={[{ id: 'docs', type: 'url', url: '/x', dataSource: { provider: 'api' } }]} />);
    const body = openRow(1);
    const group = within(body).getByRole('group', { name: /Data Source/ });
    expect(group.querySelectorAll('[data-required-marker="true"]').length).toBeGreaterThan(0);
  });

  it('moving a filled page row to group keeps only the keys the group member declares', () => {
    let emitted: Record<string, unknown> | undefined;
    render(
      <Harness
        formSchema={pageGroupSchema}
        onValue={(v) => { emitted = v; }}
        initial={[{ id: 'home', label: 'Home', type: 'page', pageName: 'home_page', params: { tab: 'a' } }]}
      />,
    );
    const body = openRow(1);
    expect(labels(body)).toEqual(expect.arrayContaining(['Page Name']));
    pickKind(body, 'group');

    const row = (emitted?.navigation as Array<Record<string, unknown>>)[0];
    expect(row).toEqual({ id: 'home', label: 'Home', type: 'group' });
    // The group's own inputs are drawn, the page's are gone.
    const after = labels(screen.getByRole('button', { name: /^#1\b/ }).closest('div.rounded-md') as HTMLElement);
    expect(after).toEqual(expect.arrayContaining(['Children']));
    expect(after).not.toContain('Page Name');
    // The closed contract accepts the row once the author adds the children a
    // group requires; the page keys it carried before would be refused.
    expect(NavigationItemSchema.safeParse({ ...row, children: [] }).success).toBe(true);
    const stale = NavigationItemSchema.safeParse({ ...row, pageName: 'home_page', params: { tab: 'a' }, children: [] });
    expect(stale.success).toBe(false);
  });

  it('draws the discriminator first in a union row', () => {
    render(<Harness initial={[{ id: 'accounts', type: 'object', objectName: 'account' }]} />);
    expect(labels(openRow(1))[0]).toBe('Type');
    // The row's summary still names the entry, not its kind.
    expect(screen.getByRole('button', { name: /^#1\b/ }).textContent).toBe('#1 — accounts');
  });
});

/* ----- objectstack#41740 — a record-typed param is a plain JSON box ----- */

describe('a record-typed row param shows no internal renderer notice (objectstack#41740)', () => {
  const notice = (widget: string) => tFormat('engine.form.fallbackJson', 'en-US', { widget });

  it('a page row\'s params (a map of free values) is a JSON box with no "no custom renderer" line', () => {
    render(<Harness formSchema={pageGroupSchema} initial={[{ id: 'home', type: 'page', pageName: 'home_page', params: { tab: 'a' } }]} />);
    const body = openRow(1);
    const params = within(body).getByRole('textbox', { name: /^Params/ });
    expect(params.tagName).toBe('TEXTAREA');
    expect((params as HTMLTextAreaElement).value).toContain('"tab"');
    expect(screen.queryByText(notice('object-fields'))).toBeNull();
    expect(body.textContent).not.toMatch(/custom renderer/);
  });

  it('control: a widget name an author wrote and nobody registers still announces its fallback', () => {
    render(
      <SchemaForm
        schema={{ type: 'object', properties: { extra: { type: 'object', additionalProperties: {} } } } as never}
        form={{ sections: [{ label: 'Main', fields: [{ field: 'extra', widget: 'gizmo' }] }] } as never}
        value={{ extra: {} }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText(notice('gizmo'))).toBeInTheDocument();
  });
});

/* ----- objectstack#41737 — a declared union row child takes its member's required ----- */

const pageSeparatorSchema = {
  type: 'object',
  properties: {
    navigation: {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'type', 'pageName'],
            properties: {
              id: { type: 'string', title: 'ID' },
              type: { type: 'string', const: 'page', title: 'Type' },
              pageName: { type: 'string', title: 'Page Name' },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            required: ['type'],
            properties: {
              id: { type: 'string', title: 'ID' },
              type: { type: 'string', const: 'separator', title: 'Type' },
            },
          },
        ],
      },
    },
  },
};

/** The row children a form declares for the union, `id` with no `required` of its own. */
function pageSeparatorForm(idSpec: Record<string, unknown>) {
  return {
    sections: [{
      label: 'Navigation',
      fields: [{
        field: 'navigation',
        type: 'repeater',
        fields: [
          { field: 'type', label: 'Type', required: true },
          { field: 'id', label: 'ID', ...idSpec },
          { field: 'pageName', label: 'Page Name', required: true },
        ],
      }],
    }],
  } as never;
}

const marked = (body: HTMLElement, label: string) => {
  const el = Array.from(body.querySelectorAll('label')).find((l) => l.textContent?.replace('*', '').trim() === label);
  expect(el, `${label} is drawn`).toBeDefined();
  return el!.querySelector('[data-required-marker="true"]') !== null;
};

describe("a declared union row child with no required of its own takes the row's member's (objectstack#41737)", () => {
  const rows = [
    { id: 'home', type: 'page', pageName: 'home_page' },
    { type: 'separator' },
  ];

  it('marks the key on the member that requires it, and not on the member where it is optional', () => {
    render(
      <SchemaForm schema={pageSeparatorSchema as never} form={pageSeparatorForm({})} value={{ navigation: rows }} onChange={() => {}} />,
    );
    expect(marked(openRow(1), 'ID')).toBe(true);
    expect(marked(openRow(2), 'ID')).toBe(false);
  });

  it("a child's own declared required still wins over the member's", () => {
    render(
      <SchemaForm
        schema={pageSeparatorSchema as never}
        form={pageSeparatorForm({ required: false })}
        value={{ navigation: rows }}
        onChange={() => {}}
      />,
    );
    expect(marked(openRow(1), 'ID')).toBe(false);
  });
});

/* ----- objectstack#41738 — no schema describe under an ENUMERATED row ------ */

const ROW_PROSE = 'Developer prose for the row input that declares no help';
const ROW_NESTED_PROSE = 'Developer prose inside the nested object form';
const TOP_PROSE = 'Developer prose for a top-level input';

const declaredRowSchema = {
  type: 'object',
  properties: {
    note: { type: 'string', title: 'Note', description: TOP_PROSE },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', title: 'Name', description: ROW_PROSE },
          caption: { type: 'string', title: 'Caption', description: 'Schema prose the declared help replaces' },
          target: {
            type: 'object',
            title: 'Target',
            properties: { field: { type: 'string', title: 'Field', description: ROW_NESTED_PROSE } },
          },
        },
      },
    },
  },
};

function declaredRowForm(widget?: string) {
  return {
    sections: [{
      label: 'Main',
      fields: [
        { field: 'note' },
        {
          field: 'items',
          type: 'repeater',
          ...(widget ? { widget } : {}),
          fields: [
            { field: 'name', label: 'Name' },
            { field: 'caption', label: 'Caption', helpText: 'Declared, translated help' },
            { field: 'target', label: 'Target' },
          ],
        },
      ],
    }],
  } as never;
}

describe('an enumerated repeater row shows no schema describe as help (objectstack#41738)', () => {
  it('card layout: an input with no declared help, and the nested form of an object input, show none; declared help stays', () => {
    render(
      <SchemaForm
        schema={declaredRowSchema as never}
        form={declaredRowForm()}
        value={{ items: [{ name: 'a', target: {} }] }}
        onChange={() => {}}
      />,
    );
    // Control: outside any repeater row the schema describe is still the help.
    expect(screen.getByText(TOP_PROSE)).toBeInTheDocument();
    openRow(1);
    expect(screen.getByText('Declared, translated help')).toBeInTheDocument();
    // The nested form is drawn, so its absent help is a fact, not a closed row.
    expect(screen.getByRole('group', { name: /Target/ })).toBeInTheDocument();
    expect(screen.queryByText(ROW_PROSE)).toBeNull();
    expect(screen.queryByText(ROW_NESTED_PROSE)).toBeNull();
  });

  it('grid layout: the nested form in a cell shows none', () => {
    render(
      <SchemaForm
        schema={declaredRowSchema as never}
        form={declaredRowForm('grid')}
        value={{ items: [{ name: 'a', target: {} }] }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText(TOP_PROSE)).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Target' })).toBeInTheDocument();
    expect(screen.queryByText(ROW_NESTED_PROSE)).toBeNull();
  });
});

type JsonNode = Record<string, any>;
type FormEntry = { field?: string; type?: string; label?: string; helpText?: string; fields?: Array<FormEntry | string> };

/** Every enumerated repeater (`type: 'repeater'` with declared `fields`) of every registered form, any depth. */
function enumeratedRepeaters(): Array<{ id: string; type: string; path: string[]; spec: FormEntry; form: unknown }> {
  const out: Array<{ id: string; type: string; path: string[]; spec: FormEntry; form: unknown }> = [];
  const walk = (type: string, form: unknown, entries: Array<FormEntry | string>, prefix: string[]) => {
    for (const e of entries) {
      if (!e || typeof e !== 'object' || !e.field) continue;
      const path = [...prefix, e.field];
      if (e.type === 'repeater' && Array.isArray(e.fields) && e.fields.length > 0) {
        out.push({ id: `${type}:${path.join('.')}`, type, path, spec: e, form });
      }
      if (Array.isArray(e.fields)) walk(type, form, e.fields, path);
    }
  };
  for (const [type, form] of Object.entries(METADATA_FORM_REGISTRY)) {
    const sections = ((form as { sections?: Array<{ fields?: FormEntry[] }> }).sections ?? []);
    walk(type, form, sections.flatMap((sec) => sec.fields ?? []), []);
  }
  return out;
}

/** Every text a form declares (labels, help), so a describe that equals one is not read as a leak. */
function declaredTexts(form: unknown): Set<string> {
  const out = new Set<string>();
  const visit = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (!n || typeof n !== 'object') return;
    for (const [k, v] of Object.entries(n)) {
      if ((k === 'label' || k === 'helpText' || k === 'description') && typeof v === 'string') out.add(v);
      else visit(v);
    }
  };
  visit(form);
  return out;
}

function servedSchema(type: string): JsonNode {
  return z.toJSONSchema(getMetadataTypeSchema(type) as unknown as z.ZodType, { io: 'input', unrepresentable: 'any' }) as JsonNode;
}

/** A node's branches, through `$ref`, `anyOf`, `oneOf` and `allOf`. */
function branchesOf(node: JsonNode | undefined, defs: JsonNode, out: JsonNode[] = [], seen = new Set<JsonNode>()): JsonNode[] {
  const n = node && typeof node.$ref === 'string' ? defs[String(node.$ref).split('/').pop()!] : node;
  if (!n || typeof n !== 'object' || seen.has(n)) return out;
  seen.add(n);
  out.push(n);
  for (const arm of [...(n.anyOf ?? []), ...(n.oneOf ?? []), ...(n.allOf ?? [])]) branchesOf(arm, defs, out, seen);
  return out;
}

/** The property node at a form path: through unions, and through an array's items or a map's values at each step. */
function nodeAt(root: JsonNode, path: string[]): JsonNode | undefined {
  const defs = root.$defs ?? {};
  let cur: JsonNode[] = [root];
  for (const seg of path) {
    const next: JsonNode[] = [];
    for (const c of cur) {
      for (const b of branchesOf(c, defs)) {
        if (b.properties?.[seg]) next.push(b.properties[seg]);
        const inner = [b.type === 'array' ? b.items : undefined, typeof b.additionalProperties === 'object' ? b.additionalProperties : undefined];
        for (const i of inner) if (i) for (const ib of branchesOf(i, defs)) if (ib.properties?.[seg]) next.push(ib.properties[seg]);
      }
    }
    cur = next;
  }
  return cur[0];
}

/** Every `description` under a node (its own excluded), through refs, unions, properties and items. */
function descriptionsUnder(node: JsonNode | undefined, defs: JsonNode): Set<string> {
  const out = new Set<string>();
  const seen = new Set<unknown>();
  const visit = (n: unknown, own: boolean) => {
    if (!n || typeof n !== 'object') return;
    const d = typeof (n as JsonNode).$ref === 'string' ? defs[String((n as JsonNode).$ref).split('/').pop()!] : n;
    if (!d || seen.has(d)) return;
    seen.add(d);
    const j = d as JsonNode;
    if (!own && typeof j.description === 'string') out.add(j.description);
    for (const arm of [...(j.anyOf ?? []), ...(j.oneOf ?? []), ...(j.allOf ?? [])]) visit(arm, own);
    for (const p of Object.values(j.properties ?? {})) visit(p, false);
    if (j.items) visit(j.items, false);
    if (j.additionalProperties && typeof j.additionalProperties === 'object') visit(j.additionalProperties, false);
  };
  visit(node, true);
  return out;
}

/**
 * One row per union member (the discriminator set), or one row; each row's
 * object-valued inputs start as `{}` so their nested forms are drawn.
 */
function rowsFor(arrayNode: JsonNode, defs: JsonNode, childFields: string[]): Array<Record<string, unknown>> {
  const array = branchesOf(arrayNode, defs).find((b) => b.type === 'array' && b.items);
  if (!array) return [{}];
  const items = branchesOf(array.items, defs);
  const members = items.filter((b) => b.type === 'object' && b.properties);
  const top = items[0];
  const union = (top.anyOf ?? top.oneOf) ? members.filter((m) => m !== top) : [];
  const disc = union.length > 1
    ? Object.keys(union[0].properties).find((k) => union.every((m) => m.properties?.[k]?.const !== undefined))
    : undefined;
  const shapes = disc ? union : [members[0] ?? {}];
  return shapes.map((m) => {
    const row: Record<string, unknown> = disc ? { [disc]: m.properties[disc].const } : {};
    for (const f of childFields) {
      const p = m.properties?.[f];
      if (!p || f === disc) continue;
      const arms = branchesOf(p, defs);
      const objectArm = arms.some((b) => b.type === 'object' && b.properties && Object.keys(b.properties).length > 0);
      if (objectArm && !arms.some((b) => b.type === 'string')) row[f] = {};
    }
    return row;
  });
}

describe('every enumerated repeater of every registered form shows no schema describe under its rows (objectstack#41738)', () => {
  const repeaters = enumeratedRepeaters();

  it('controls: the enumeration finds the named repeaters', () => {
    const ids = repeaters.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(['view:columns', 'view:sort', 'app:navigation', 'app:areas', 'app:areas.navigation']));
  });

  for (const { id, type, path, spec, form } of repeaters) {
    it(id, () => {
      const root = servedSchema(type);
      const defs = root.$defs ?? {};
      const node = nodeAt(root, path);
      expect(node, `${id}: no schema node at the path`).toBeDefined();
      const declared = declaredTexts(form);
      // A describe a form also declares as its own text may show.
      const prose = new Set([...descriptionsUnder(node, defs)].filter((d) => !declared.has(d)));
      const childFields = (spec.fields ?? []).map((c) => (typeof c === 'string' ? c : c.field!)).filter(Boolean);
      const rows = rowsFor(node!, defs, childFields);
      const { container } = render(
        <SchemaForm
          schema={{ type: 'object', $defs: defs, properties: { host: node } } as never}
          form={{ sections: [{ label: 'Host', fields: [{ ...spec, field: 'host', helpText: 'Host' }] }] } as never}
          value={{ host: rows }}
          onChange={() => {}}
        />,
      );
      const toggles = screen.queryAllByRole('button', { name: /^#\d+\b/ });
      const leaks = new Set<string>();
      const seen = new Set<string>();
      // A help line is the muted line under a row's label (`FieldRow`).
      const read = () => {
        for (const el of container.querySelectorAll('div.text-xs.text-muted-foreground')) {
          const text = el.textContent?.trim() ?? '';
          seen.add(text);
          if (prose.has(text)) leaks.add(text);
        }
      };
      if (toggles.length === 0) read();
      for (const toggle of toggles) {
        fireEvent.click(toggle);
        read();
        fireEvent.click(toggle);
      }
      // Control: the selector reads the host row's own declared help, so a class
      // rename turns this red instead of leaving the leak check reading nothing.
      expect(seen.has('Host'), `${id}: the help-line selector found no help line`).toBe(true);
      expect([...leaks], `${id}: schema describe shown under a row`).toEqual([]);
    });
  }
});
