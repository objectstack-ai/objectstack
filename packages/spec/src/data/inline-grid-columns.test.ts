// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  DEFAULT_MAX_INLINE_GRID_COLUMNS,
  deriveInlineGridColumns,
  deriveInlineGridSortField,
  deriveInlineRowFormFields,
  isInlineRowFormOffered,
} from './inline-grid-columns';
import { INLINE_GRID_SORT_FIELDS } from './inline-grid-sort-fields';
import { FieldType, InlineGridColumnSchema } from './field.zod';

/**
 * The default columns of an inline master-detail grid with no authored
 * columns. The fixtures are the renderer's own `deriveColumns` cases
 * (objectui `packages/plugin-form/src/deriveMasterDetail.test.ts`), so the two
 * agree on the cases the renderer pins: the same names, the same order, the
 * same overflow collapsed into the column chooser.
 */
describe('deriveInlineGridColumns', () => {
  const taskSchema = {
    name: 'showcase_task',
    fields: {
      id: { type: 'text', system: true },
      title: { type: 'text', label: 'Title', required: true },
      status: { type: 'select', label: 'Status', options: [{ label: 'To Do', value: 'todo' }] },
      estimate_hours: { type: 'number', label: 'Estimate (h)' },
      budget: { type: 'currency', label: 'Budget' },
      due_date: { type: 'date', label: 'Due Date' },
      assignee: { type: 'lookup', label: 'Assignee', reference: 'user' },
      project: { type: 'master_detail', label: 'Project', reference: 'showcase_project', required: true },
      health: { type: 'formula', label: 'Health', expression: 'x' },
      created_at: { type: 'datetime' },
    },
  };

  const names = (cols: { name: string }[]) => cols.map((c) => c.name);
  const visible = (cols: { name: string; defaultHidden?: true }[]) => cols.filter((c) => !c.defaultHidden).map((c) => c.name);

  it('draws every editable child field in field order, skipping system, audit, the relationship and non-editable types', () => {
    expect(deriveInlineGridColumns(taskSchema, { relationshipField: 'project' })).toEqual([
      { name: 'title' },
      { name: 'status' },
      { name: 'estimate_hours' },
      { name: 'budget' },
      { name: 'due_date' },
      { name: 'assignee' },
    ]);
  });

  it('without a relationship field, the relationship is an ordinary lookup column', () => {
    expect(names(deriveInlineGridColumns(taskSchema, { maxColumns: 0 }))).toContain('project');
  });

  it('skips sort-position names, `readonly` / `hidden` fields, and anything in `exclude`', () => {
    const def = {
      fields: {
        line_no: { type: 'number' },
        sort_order: { type: 'number' },
        frozen: { type: 'text', readonly: true },
        secret: { type: 'text', hidden: true },
        owner: { type: 'lookup', reference: 'sys_user' },
        note: { type: 'text' },
        qty: { type: 'number' },
      },
    };
    expect(names(deriveInlineGridColumns(def, { exclude: ['note'] }))).toEqual(['qty']);
  });

  it('keeps file-family fields (an upload cell) and drops rich text, JSON and computed types', () => {
    const def = {
      fields: {
        receipt: { type: 'file' },
        photo: { type: 'image' },
        body: { type: 'richtext' },
        meta: { type: 'json' },
        place: { type: 'location' },
        seq: { type: 'autonumber' },
        total: { type: 'summary' },
        memo: { type: 'textarea' },
      },
    };
    expect(names(deriveInlineGridColumns(def))).toEqual(['receipt', 'photo', 'memo']);
  });

  describe('the column budget collapses, never drops', () => {
    const wideSchema = {
      fields: {
        title: { type: 'text', required: true },
        assignee: { type: 'text' },
        status: { type: 'select', required: true },
        priority: { type: 'select' },
        estimate_hours: { type: 'number' },
        progress: { type: 'text' },
        done: { type: 'boolean' },
        due_date: { type: 'date' },
        start_date: { type: 'date' },
        end_date: { type: 'date' },
        labels: { type: 'text' },
        notes: { type: 'text' },
        parent: { type: 'master_detail', reference: 'p', required: true },
      },
    };

    it(`returns every column, ${DEFAULT_MAX_INLINE_GRID_COLUMNS} of them visible, in field order`, () => {
      const cols = deriveInlineGridColumns(wideSchema, { relationshipField: 'parent' });
      expect(cols).toHaveLength(12);
      expect(names(cols)).toEqual(Object.keys(wideSchema.fields).filter((n) => n !== 'parent'));
      expect(visible(cols)).toEqual(['title', 'status', 'priority', 'estimate_hours', 'done', 'due_date']);
    });

    it('collapses the low-signal text columns into the chooser', () => {
      const byName = Object.fromEntries(deriveInlineGridColumns(wideSchema, { relationshipField: 'parent' }).map((c) => [c.name, c]));
      expect(byName.notes).toEqual({ name: 'notes', defaultHidden: true });
      expect(byName.labels).toEqual({ name: 'labels', defaultHidden: true });
    });

    it('`maxColumns: 0` marks no column hidden', () => {
      const cols = deriveInlineGridColumns(wideSchema, { relationshipField: 'parent', maxColumns: 0 });
      expect(cols).toHaveLength(12);
      expect(cols.every((c) => c.defaultHidden === undefined)).toBe(true);
    });

    it('keeps every required column visible, even past the budget', () => {
      const reqHeavy = {
        fields: {
          a: { type: 'text', required: true },
          b: { type: 'text', required: true },
          c: { type: 'text', required: true },
          d: { type: 'text', required: true },
          e: { type: 'text', required: true },
          f: { type: 'text', required: true },
          g: { type: 'text', required: true },
          h: { type: 'text' },
          parent: { type: 'master_detail', reference: 'p', required: true },
        },
      };
      const cols = deriveInlineGridColumns(reqHeavy, { relationshipField: 'parent' });
      expect(visible(cols)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
      expect(cols.find((c) => c.name === 'h')).toEqual({ name: 'h', defaultHidden: true });
    });

    it('a computed column is never required, so `required` does not keep it visible', () => {
      const def = {
        fields: {
          name: { type: 'text' },
          a: { type: 'select' },
          b: { type: 'select' },
          c: { type: 'select' },
          d: { type: 'select' },
          e: { type: 'select' },
          line_total: { type: 'currency', required: true, expression: { dialect: 'cel', source: 'record.qty * record.price' } },
        },
      };
      const cols = deriveInlineGridColumns(def);
      expect(cols.find((c) => c.name === 'line_total')).toEqual({ name: 'line_total', defaultHidden: true });
      expect(visible(cols)).toEqual(['name', 'a', 'b', 'c', 'd', 'e']);
    });
  });

  it('returns no columns for a definition with no field map', () => {
    expect(deriveInlineGridColumns(undefined)).toEqual([]);
    expect(deriveInlineGridColumns(null)).toEqual([]);
    expect(deriveInlineGridColumns('line')).toEqual([]);
    expect(deriveInlineGridColumns({ name: 'line' })).toEqual([]);
  });

  it('every derived entry is a valid identity-only `inlineColumns` entry', () => {
    const wide = { fields: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}`, { type: 'text' }])) };
    const cols = deriveInlineGridColumns(wide);
    expect(cols.some((c) => c.defaultHidden)).toBe(true);
    for (const col of cols) expect(InlineGridColumnSchema.parse(col)).toEqual(col);
  });
});

/**
 * [#21091] The fields of an inline grid's per-row expand form. The first two
 * fixtures are the renderer's own per-row expand form cases (recorded in
 * `packages/spec/liveness/field.json`, row `inlineColumns`), asserted here as
 * whole lists rather than as the `toContain` probes they are there.
 */
describe('deriveInlineRowFormFields', () => {
  const taskSchema = {
    name: 'showcase_task',
    fields: {
      id: { type: 'text', system: true },
      title: { type: 'text', label: 'Title', required: true },
      status: { type: 'select', label: 'Status', options: [{ label: 'To Do', value: 'todo' }] },
      estimate_hours: { type: 'number', label: 'Estimate (h)' },
      budget: { type: 'currency', label: 'Budget' },
      due_date: { type: 'date', label: 'Due Date' },
      assignee: { type: 'lookup', label: 'Assignee', reference: 'user' },
      project: { type: 'master_detail', label: 'Project', reference: 'showcase_project', required: true },
      health: { type: 'formula', label: 'Health', expression: 'x' },
      created_at: { type: 'datetime' },
    },
  };

  it('returns the business fields in field order, skipping system, audit, the relationship and computed types', () => {
    expect(deriveInlineRowFormFields(taskSchema, { relationshipField: 'project' })).toEqual([
      'title', 'status', 'estimate_hours', 'budget', 'due_date', 'assignee',
    ]);
  });

  it('keeps the rich input types the grid omits, and drops the computed ones', () => {
    const rich = {
      fields: {
        title: { type: 'text', required: true },
        parent: { type: 'master_detail', reference: 'p', required: true },
        notes: { type: 'textarea' },
        cover: { type: 'image' },
        attachment: { type: 'file' },
        total: { type: 'summary' },
      },
    };
    expect(deriveInlineRowFormFields(rich, { relationshipField: 'parent' })).toEqual(['title', 'notes', 'cover', 'attachment']);
  });

  it('keeps `readonly` fields and every type a cell cannot edit; drops `system`, `hidden`, sort positions and `exclude`', () => {
    const def = {
      fields: {
        line_no: { type: 'number' },
        sort_order: { type: 'number' },
        frozen: { type: 'text', readonly: true },
        secret: { type: 'text', hidden: true },
        internal: { type: 'text', system: true },
        owner: { type: 'lookup', reference: 'sys_user' },
        body: { type: 'richtext' },
        meta: { type: 'json' },
        place: { type: 'location' },
        page: { type: 'html' },
        doc: { type: 'markdown' },
        seq: { type: 'autonumber' },
        roll: { type: 'rollup' },
        note: { type: 'text' },
      },
    };
    expect(deriveInlineRowFormFields(def, { exclude: ['note'] })).toEqual(['frozen', 'body', 'meta', 'place', 'page', 'doc']);
  });

  it('without a relationship field, the relationship is an ordinary field', () => {
    expect(deriveInlineRowFormFields(taskSchema)).toContain('project');
  });

  it('returns no fields for a definition with no field map', () => {
    expect(deriveInlineRowFormFields(undefined)).toEqual([]);
    expect(deriveInlineRowFormFields(null)).toEqual([]);
    expect(deriveInlineRowFormFields('line')).toEqual([]);
    expect(deriveInlineRowFormFields({ name: 'line' })).toEqual([]);
  });

  it('the derived grid draws a subset of the derived form: the form has every column, in the same order', () => {
    const wide = {
      fields: {
        ...taskSchema.fields,
        body: { type: 'richtext' },
        frozen: { type: 'number', readonly: true },
        ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`f${i}`, { type: 'text' }])),
      },
    };
    const opts = { relationshipField: 'project' };
    const form = deriveInlineRowFormFields(wide, opts);
    const columns = deriveInlineGridColumns(wide, opts).map((c) => c.name);
    expect(columns.length).toBeGreaterThan(0);
    expect(form.filter((name) => columns.includes(name))).toEqual(columns);
    expect(form.filter((name) => !columns.includes(name))).toEqual(['body', 'frozen']);
  });
});

/**
 * [#21091] When an inline grid offers its per-row expand form — the condition
 * the renderer applies before it hands a row an expand control (recorded in
 * `packages/spec/liveness/field.json`, row `inlineColumns`).
 */
describe('isInlineRowFormOffered', () => {
  it('always in the `form` factor: the row form IS the editor', () => {
    expect(isInlineRowFormOffered({ inlineMode: 'form', formFields: ['a'], columns: [{ name: 'a' }, { name: 'b' }] })).toBe(true);
    expect(isInlineRowFormOffered({ inlineMode: 'form' })).toBe(true);
  });

  it('in the `grid` factor, only when some form field is missing from the columns, by name', () => {
    expect(isInlineRowFormOffered({ inlineMode: 'grid', formFields: ['a', 'b', 'c'], columns: [{ name: 'a' }, { name: 'b' }] })).toBe(true);
    expect(isInlineRowFormOffered({ inlineMode: 'grid', formFields: ['a', 'b'], columns: [{ name: 'a' }, { name: 'b' }] })).toBe(false);
    expect(isInlineRowFormOffered({ inlineMode: 'grid', formFields: ['b', 'a'], columns: [{ name: 'a' }, { name: 'b' }] })).toBe(false);
    expect(isInlineRowFormOffered({ inlineMode: 'grid', formFields: ['a'], columns: [{ name: 'a' }, { name: 'b' }] })).toBe(false);
  });

  it('equal counts do not hide a form field the grid lacks: a computed column stands in for no input', () => {
    // The card's example: `total` is a computed column the row form leaves out,
    // so three columns against three form fields still leave `notes` unentered.
    expect(isInlineRowFormOffered({
      inlineMode: 'grid',
      formFields: ['qty', 'price', 'notes'],
      columns: [{ name: 'qty' }, { name: 'price' }, { name: 'total' }],
    })).toBe(true);
    expect(isInlineRowFormOffered({
      formFields: ['qty', 'price', 'notes'],
      columns: [{ name: 'qty' }, { name: 'price' }, { name: 'total' }],
    })).toBe(true);
    // The same lists as the derivations hand them over, from one child.
    const child = {
      fields: {
        order: { type: 'master_detail', reference: 'order' },
        qty: { type: 'number' },
        price: { type: 'currency' },
        notes: { type: 'richtext' },
        total: { type: 'formula', expression: 'qty * price' },
      },
    };
    const formFields = deriveInlineRowFormFields(child, { relationshipField: 'order' });
    expect(formFields).toEqual(['qty', 'price', 'notes']);
    expect(isInlineRowFormOffered({ inlineMode: 'grid', formFields, columns: [{ name: 'qty' }, { name: 'price' }, { name: 'total' }] })).toBe(true);
    // Fewer form fields than columns, one of them still missing from the grid.
    expect(isInlineRowFormOffered({ inlineMode: 'grid', formFields: ['notes'], columns: [{ name: 'qty' }, { name: 'total' }] })).toBe(true);
  });

  it('reads a string entry as the name and an object entry by its `name`; an entry naming no field is skipped', () => {
    expect(isInlineRowFormOffered({ formFields: ['a', 'b'], columns: ['a', 'b'] })).toBe(false);
    expect(isInlineRowFormOffered({ formFields: [{ name: 'a' }, { name: 'b' }], columns: [{ name: 'a' }, 'b'] })).toBe(false);
    expect(isInlineRowFormOffered({ formFields: [{ name: 'c' }], columns: ['a', 'b'] })).toBe(true);
    expect(isInlineRowFormOffered({ formFields: [{ label: 'c' }, '', null, 7], columns: [] })).toBe(false);
    // A column naming no field covers nothing.
    expect(isInlineRowFormOffered({ formFields: ['a'], columns: [{ label: 'a' }, null] })).toBe(true);
  });

  it('with no form factor, the same name comparison decides; an absent list is empty', () => {
    expect(isInlineRowFormOffered({ formFields: ['a'], columns: [] })).toBe(true);
    expect(isInlineRowFormOffered({ formFields: ['a'] })).toBe(true);
    expect(isInlineRowFormOffered({ formFields: ['a'], columns: [{ name: 'a' }] })).toBe(false);
    expect(isInlineRowFormOffered({ columns: [{ name: 'a' }] })).toBe(false);
    expect(isInlineRowFormOffered({})).toBe(false);
  });
});

/**
 * The child field an inline grid stamps each line's position into and orders
 * its rows by. The renderer's rule (`deriveDetail`, objectui
 * `packages/plugin-form/src/deriveMasterDetail.ts`): the first child field, in
 * field-map order, that is a `number` and carries a sort-position name.
 */
describe('deriveInlineGridSortField', () => {
  it('resolves the sort-position field the child declares', () => {
    const def = { fields: { name: { type: 'text' }, qty: { type: 'number' }, position: { type: 'number' } } };
    expect(deriveInlineGridSortField(def)).toBe('position');
  });

  it('takes the first match in the child\'s FIELD order, not the order of the names', () => {
    const def = { fields: { line_no: { type: 'number' }, name: { type: 'text' }, position: { type: 'number' } } };
    expect(deriveInlineGridSortField(def)).toBe('line_no');
  });

  it('reads no flag: a hidden, readonly or system number still holds the position', () => {
    expect(deriveInlineGridSortField({ fields: { sequence: { type: 'number', hidden: true } } })).toBe('sequence');
    expect(deriveInlineGridSortField({ fields: { sort: { type: 'number', readonly: true, system: true } } })).toBe('sort');
  });

  // [#46726] The grid writes 0, 1, 2, … into the field it is given, so a field
  // of any other type would lose what people typed in it.
  it.each(FieldType.options.filter((type) => type !== 'number'))(
    'a `%s` field is no position, whatever its name',
    (type) => {
      for (const name of INLINE_GRID_SORT_FIELDS) {
        expect(deriveInlineGridSortField({ fields: { [name]: { type } } }), name).toBeUndefined();
      }
    },
  );

  it('passes over a sort-named field of another type and takes the number after it', () => {
    const def = { fields: { sequence: { type: 'text' }, sort: { type: 'select' }, line_no: { type: 'number' } } };
    expect(deriveInlineGridSortField(def)).toBe('line_no');
  });

  it('a sort-named field that is no number is drawn by both derivations, beside the number that is not', () => {
    const def = { fields: { name: { type: 'text' }, sequence: { type: 'text' }, sort: { type: 'select' }, position: { type: 'number' } } };
    expect(deriveInlineGridColumns(def).map((c) => c.name)).toEqual(['name', 'sequence', 'sort']);
    expect(deriveInlineRowFormFields(def)).toEqual(['name', 'sequence', 'sort']);
  });

  it('is the one sort-position name both derivations leave out', () => {
    const def = { fields: { name: { type: 'text' }, sort_order: { type: 'number' } } };
    const sortField = deriveInlineGridSortField(def);
    expect(sortField).toBe('sort_order');
    expect(deriveInlineGridColumns(def).map((c) => c.name)).not.toContain(sortField);
    expect(deriveInlineRowFormFields(def)).not.toContain(sortField);
  });

  it('a name that only resembles one resolves nothing, and neither does a missing field map', () => {
    expect(deriveInlineGridSortField({ fields: { order: { type: 'number' }, rank: { type: 'number' } } })).toBeUndefined();
    expect(deriveInlineGridSortField({})).toBeUndefined();
    expect(deriveInlineGridSortField(undefined)).toBeUndefined();
  });
});
