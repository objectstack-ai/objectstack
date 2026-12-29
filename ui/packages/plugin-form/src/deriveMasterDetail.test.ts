import { describe, it, expect } from 'vitest';
import { normalizeSchemaReferenceKeys } from '@object-ui/core';
import { findRelationshipField, deriveColumns, deriveDetail, deriveFormFields, resolveInlineMode, fieldTypeToColumnType, hydrateColumns, placingGroupOverrides } from './deriveMasterDetail';
import { en } from '@object-ui/i18n';
import { deriveInlineGridSortField } from '@objectstack/spec/data';

/** The `en` session's word for a boolean value: what `useBooleanValueLabel`
 *  (`@object-ui/fields`) draws under `en`. The derive functions require one
 *  (objectui#12924). */
const booleanLabel = (value: boolean) => (value ? en.common.yes : en.common.no);

const taskSchema = {
  name: 'showcase_task',
  fields: {
    id: { type: 'text', system: true },
    title: { type: 'text', label: 'Title', required: true },
    status: { type: 'select', label: 'Status', options: [{ label: 'To Do', value: 'todo' }, { label: 'Done', value: 'done' }] },
    estimate_hours: { type: 'number', label: 'Estimate (h)' },
    budget: { type: 'currency', label: 'Budget' },
    due_date: { type: 'date', label: 'Due Date' },
    assignee: { type: 'lookup', label: 'Assignee', reference: 'user', displayField: 'name' },
    project: { type: 'master_detail', label: 'Project', reference: 'showcase_project', required: true },
    health: { type: 'formula', label: 'Health', expression: 'x' },
    created_at: { type: 'datetime' },
  },
};

describe('fieldTypeToColumnType', () => {
  it('maps object field types to grid column types', () => {
    expect(fieldTypeToColumnType('number')).toBe('number');
    expect(fieldTypeToColumnType('currency')).toBe('currency');
    expect(fieldTypeToColumnType('select')).toBe('select');
    expect(fieldTypeToColumnType('master_detail')).toBe('lookup');
    expect(fieldTypeToColumnType('email')).toBe('text');
  });

  /**
   * objectui#3569 — `date` / `datetime` / `time` used to collapse onto the ONE
   * `date` column type, which put a datetime into an `<input type="date">`.
   * That control emits a bare `YYYY-MM-DD`, so a user who merely re-picked the
   * day wrote the record's time component out of existence. The grid cannot
   * choose the right control (or the right read-only formatting) unless the
   * distinction survives this mapping, so it is asserted here, at the producer.
   */
  it('keeps date / datetime / time as three distinct column types (#3569)', () => {
    expect(fieldTypeToColumnType('date')).toBe('date');
    expect(fieldTypeToColumnType('datetime')).toBe('datetime');
    expect(fieldTypeToColumnType('time')).toBe('time');
  });

  // objectstack#36043 — each of these used to fold into a number box, a
  // yes/no select or a plain text box.
  it('maps people, multi-select, tags, check and rating to their own cells', () => {
    expect(fieldTypeToColumnType('user')).toBe('user');
    expect(fieldTypeToColumnType('multiselect')).toBe('multiselect');
    expect(fieldTypeToColumnType('checkboxes')).toBe('multiselect');
    expect(fieldTypeToColumnType('tags')).toBe('tags');
    expect(fieldTypeToColumnType('boolean')).toBe('boolean');
    expect(fieldTypeToColumnType('toggle')).toBe('boolean');
    expect(fieldTypeToColumnType('rating')).toBe('rating');
    // CONTROL: their neighbours keep their cells.
    expect(fieldTypeToColumnType('select')).toBe('select');
    expect(fieldTypeToColumnType('radio')).toBe('select');
    expect(fieldTypeToColumnType('percent')).toBe('number');
    expect(fieldTypeToColumnType('lookup')).toBe('lookup');
  });

  it('maps the spec file-family media types to a file column', () => {
    expect(fieldTypeToColumnType('file')).toBe('file');
    expect(fieldTypeToColumnType('image')).toBe('file');
    expect(fieldTypeToColumnType('avatar')).toBe('file');
  });

  // #2655: `attachment` is not a `@objectstack/spec` field type (media types are
  // file/image/avatar/video/audio), so the renderer does not model it — it falls
  // through to the plain-text default rather than being special-cased to file.
  it('does not special-case the non-spec `attachment` type', () => {
    expect(fieldTypeToColumnType('attachment')).toBe('text');
  });
});

describe('findRelationshipField', () => {
  it('finds the master_detail field pointing at the parent', () => {
    expect(findRelationshipField(taskSchema, 'showcase_project')).toBe('project');
  });
  it('prefers master_detail over lookup', () => {
    const s = { fields: { a: { type: 'lookup', reference: 'p' }, b: { type: 'master_detail', reference: 'p' } } };
    expect(findRelationshipField(s, 'p')).toBe('b');
  });
  it('returns undefined when no field references the parent', () => {
    expect(findRelationshipField(taskSchema, 'nope')).toBeUndefined();
  });
});

describe('deriveColumns', () => {
  it('derives editable columns, skipping system/audit/FK/non-editable fields', () => {
    const cols = deriveColumns(taskSchema, { booleanLabel, relationshipField: 'project' });
    const names = cols.map((c) => c.name);
    expect(names).toEqual(['title', 'status', 'estimate_hours', 'budget', 'due_date', 'assignee']);
    // id (system), created_at (audit), project (FK), health (formula) excluded
    expect(names).not.toContain('id');
    expect(names).not.toContain('project');
    expect(names).not.toContain('health');
    expect(names).not.toContain('created_at');
  });

  it('tells the cell each option\'s condition, a removed one\'s included (objectstack#45521, objectstack#46040)', () => {
    const removed = { dialect: 'cel', source: "false && (record.a == 'b')" };
    const status = { type: 'select', options: [{ label: 'Old', value: 'old', visibleWhen: removed }, { label: 'New', value: 'new', visibleWhen: "record.a == 'b'" }] };
    expect(deriveColumns({ name: 'line', fields: { status } } as never, { booleanLabel })[0].options)
      .toEqual([{ label: 'Old', value: 'old', visibleWhen: removed }, { label: 'New', value: 'new', visibleWhen: "record.a == 'b'" }]);
  });

  it('carries type, options, required and lookup reference through', () => {
    const cols = deriveColumns(taskSchema, { booleanLabel, relationshipField: 'project' });
    const byName = Object.fromEntries(cols.map((c) => [c.name, c]));
    expect(byName.title).toMatchObject({ type: 'text', label: 'Title', required: true });
    expect(byName.status).toMatchObject({ type: 'select', options: [{ label: 'To Do', value: 'todo' }, { label: 'Done', value: 'done' }] });
    expect(byName.estimate_hours.type).toBe('number');
    expect(byName.budget.type).toBe('currency');
    expect(byName.assignee).toMatchObject({ type: 'lookup', reference: 'user', displayField: 'name' });
  });

  /**
   * objectui#11070 round 6: the display pointer is read in the spec's spelling
   * alone. The retired `display_field` sets nothing on a def handed straight
   * in, and the same def after the ingestion fold (objectui#7650 ruling A,
   * which `ObjectStackAdapter.getObjectSchema` runs) carries it as
   * `displayField`. The snake spelling is the INPUT of both cases.
   */
  it('reads `displayField` alone: a `display_field` def sets nothing raw, and keeps its value once folded', () => {
    const snakeSchema = () => ({
      name: 'line',
      fields: { assignee: { type: 'lookup', label: 'Assignee', reference: 'user', display_field: 'full_name' } },
    });
    const raw = deriveColumns(snakeSchema(), { booleanLabel }).find((c) => c.name === 'assignee');
    expect(raw).toMatchObject({ type: 'lookup', reference: 'user' });
    expect(raw?.displayField).toBeUndefined();
    expect(hydrateColumns([{ name: 'assignee' }], snakeSchema(), { booleanLabel })[0].displayField).toBeUndefined();

    const folded = normalizeSchemaReferenceKeys(snakeSchema());
    expect(deriveColumns(folded, { booleanLabel }).find((c) => c.name === 'assignee')?.displayField).toBe('full_name');
    expect(hydrateColumns([{ name: 'assignee' }], folded, { booleanLabel })[0].displayField).toBe('full_name');
  });

  it('carries field-level CEL conditional rules (readonlyWhen / requiredWhen) onto columns', () => {
    const schema = {
      name: 'line',
      fields: {
        parent: { type: 'master_detail', reference: 'order' },
        qty: { type: 'number', label: 'Qty', readonlyWhen: "parent.status == 'paid'" },
        note: { type: 'text', label: 'Note', requiredWhen: 'record.qty >= 100' },
        // `conditionalRequired` was retired in @objectstack/spec 17 (#3855) and
        // is no longer read as a `requiredWhen` alias — it is now a hard parse
        // rejection upstream, so it must not silently gate a column here.
        memo: { type: 'text', label: 'Memo', conditionalRequired: 'record.qty >= 1' },
      },
    };
    const byName = Object.fromEntries(deriveColumns(schema, { booleanLabel, relationshipField: 'parent' }).map((c) => [c.name, c]));
    expect(byName.qty.readonlyWhen).toBe("parent.status == 'paid'");
    expect(byName.note.requiredWhen).toBe('record.qty >= 100');
    expect(byName.memo.requiredWhen).toBeUndefined();
  });

  it('keeps file/image fields as upload columns instead of dropping them (#2360)', () => {
    const schema = {
      name: 'expense_line',
      fields: {
        expense: { type: 'master_detail', reference: 'expense' },
        description: { type: 'text', label: 'Description' },
        receipt: { type: 'file', label: 'Receipt', multiple: true, accept: ['image/*', '.pdf'] },
        photo: { type: 'image', label: 'Photo' },
      },
    };
    const byName = Object.fromEntries(deriveColumns(schema, { booleanLabel, relationshipField: 'expense' }).map((c) => [c.name, c]));
    expect(byName.receipt).toMatchObject({ type: 'file', multiple: true, accept: ['image/*', '.pdf'] });
    // Image fields restrict the picker to images when no accept list is declared.
    expect(byName.photo).toMatchObject({ type: 'file', accept: ['image/*'] });
  });
});

describe('deriveColumns curation (column budget)', () => {
  const wideSchema = {
    name: 'wide',
    fields: {
      title: { type: 'text', label: 'Title', required: true },
      assignee: { type: 'text', label: 'Assignee' },
      status: { type: 'select', label: 'Status', required: true, options: [{ label: 'A', value: 'a' }] },
      priority: { type: 'select', label: 'Priority', options: [{ label: 'Hi', value: 'hi' }] },
      estimate_hours: { type: 'number', label: 'Estimate' },
      progress: { type: 'text', label: 'Progress' },
      done: { type: 'boolean', label: 'Done' },
      due_date: { type: 'date', label: 'Due' },
      start_date: { type: 'date', label: 'Start' },
      end_date: { type: 'date', label: 'End' },
      labels: { type: 'text', label: 'Labels' },
      notes: { type: 'text', label: 'Notes' },
      parent: { type: 'master_detail', label: 'Parent', reference: 'p', required: true },
    },
  };

  const visible = (cols: any[]) => cols.filter((c) => !c.defaultHidden).map((c) => c.name);

  it('returns ALL columns — none dropped — and defaults a focused 6 visible', () => {
    const cols = deriveColumns(wideSchema, { booleanLabel, relationshipField: 'parent' });
    expect(cols.length).toBe(12);              // every editable column kept (parent FK excluded)
    expect(visible(cols).length).toBe(6);      // default-visible budget
    expect(cols.some((c) => c.defaultHidden)).toBe(true); // the rest collapsed, not gone
  });

  it('always keeps required columns visible (never default-hidden)', () => {
    const cols = deriveColumns(wideSchema, { booleanLabel, relationshipField: 'parent' });
    expect(visible(cols)).toContain('title');  // name-like + required
    expect(visible(cols)).toContain('status'); // required
  });

  it('collapses low-signal text columns into the chooser (hidden, not dropped)', () => {
    const cols = deriveColumns(wideSchema, { booleanLabel, relationshipField: 'parent' });
    const byName = Object.fromEntries(cols.map((c) => [c.name, c]));
    expect(byName.notes).toBeDefined();
    expect(byName.notes.defaultHidden).toBe(true);
    expect(byName.labels.defaultHidden).toBe(true);
  });

  it('preserves schema order (including hidden columns)', () => {
    const names = deriveColumns(wideSchema, { booleanLabel, relationshipField: 'parent' }).map((c) => c.name);
    const sorted = [...names].sort(
      (a, b) => Object.keys(wideSchema.fields).indexOf(a) - Object.keys(wideSchema.fields).indexOf(b),
    );
    expect(names).toEqual(sorted);
  });

  it('maxColumns: 0 marks no column hidden (all visible)', () => {
    const cols = deriveColumns(wideSchema, { booleanLabel, relationshipField: 'parent', maxColumns: 0 });
    expect(cols.length).toBe(12);
    expect(cols.every((c) => !c.defaultHidden)).toBe(true);
  });

  it('keeps all required columns visible even if more than the budget', () => {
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
    const cols = deriveColumns(reqHeavy, { booleanLabel, relationshipField: 'parent' });
    expect(visible(cols)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']); // 7 required visible
    expect(cols.find((c) => c.name === 'h')?.defaultHidden).toBe(true); // non-required collapsed
    expect(cols.length).toBe(8); // nothing dropped
  });
});

describe('deriveFormFields (per-row expand form)', () => {
  it('returns business fields, excluding system/audit/FK/computed', () => {
    const fields = deriveFormFields(taskSchema, { relationshipField: 'project' });
    expect(fields).toContain('title');
    expect(fields).toContain('status');
    expect(fields).toContain('assignee');
    expect(fields).not.toContain('id');         // system
    expect(fields).not.toContain('created_at'); // audit
    expect(fields).not.toContain('project');    // back-reference FK
    expect(fields).not.toContain('health');     // formula (computed)
  });

  it('keeps rich input types the grid omits (textarea/file/etc.)', () => {
    const rich = {
      fields: {
        title: { type: 'text', required: true },
        parent: { type: 'master_detail', reference: 'p', required: true },
        notes: { type: 'textarea' },
        cover: { type: 'image' },
        attachment: { type: 'file' },
        total: { type: 'summary' }, // computed → excluded
      },
    };
    const fields = deriveFormFields(rich, { relationshipField: 'parent' });
    expect(fields).toEqual(expect.arrayContaining(['title', 'notes', 'cover', 'attachment']));
    expect(fields).not.toContain('total');
    expect(fields).not.toContain('parent');
  });

  it('is surfaced on deriveDetail output', () => {
    const d = deriveDetail('showcase_task', taskSchema, 'showcase_project', { booleanLabel });
    expect(Array.isArray(d.formFields)).toBe(true);
    expect(d.formFields).toContain('title');
    expect(d.formFields).not.toContain('project');
  });
});

describe('hydrateColumns (fill types on bare author columns)', () => {
  it('infers each bare {name,label} column\'s widget type from the child schema', () => {
    const cols = hydrateColumns(
      [
        { name: 'title', label: 'Title' },
        { name: 'status', label: 'Status' },
        { name: 'estimate_hours', label: 'Est' },
        { name: 'budget', label: 'Budget' },
        { name: 'due_date', label: 'Due' },
        { name: 'assignee', label: 'Owner' },
      ] as any,
      taskSchema,
      { booleanLabel },
    );
    const byName = Object.fromEntries(cols.map((c) => [c.name, c]));
    expect(byName.title.type).toBe('text');
    expect(byName.status).toMatchObject({ type: 'select', options: [{ label: 'To Do', value: 'todo' }, { label: 'Done', value: 'done' }] });
    expect(byName.estimate_hours.type).toBe('number');
    expect(byName.budget.type).toBe('currency');
    expect(byName.due_date.type).toBe('date');
    expect(byName.assignee).toMatchObject({ type: 'lookup', reference: 'user', displayField: 'name' });
  });

  it('preserves the author\'s column set, order and labels', () => {
    const cols = hydrateColumns(
      [{ name: 'due_date', label: '合同时间' }, { name: 'status', label: 'Status' }] as any,
      taskSchema,
      { booleanLabel },
    );
    expect(cols.map((c) => c.name)).toEqual(['due_date', 'status']); // order kept, no extra columns
    expect(cols[0].label).toBe('合同时间'); // author label kept, not schema's "Due Date"
  });

  it('hydrates a bare file-field column into an upload column with its constraints (#2360)', () => {
    const schema = {
      fields: {
        expense: { type: 'master_detail', reference: 'expense' },
        receipt: { type: 'file', label: 'Receipt', multiple: true, accept: ['.pdf'] },
        photo: { type: 'image', label: 'Photo' },
      },
    };
    const cols = hydrateColumns([{ name: 'receipt' }, { name: 'photo' }] as any, schema, { booleanLabel });
    expect(cols[0]).toMatchObject({ type: 'file', multiple: true, accept: ['.pdf'] });
    expect(cols[1]).toMatchObject({ type: 'file', accept: ['image/*'] });
  });

  it('never overrides an explicit type the author already set', () => {
    const cols = hydrateColumns(
      [{ name: 'status', label: 'Status', type: 'text' }] as any,
      taskSchema,
      { booleanLabel },
    );
    expect(cols[0].type).toBe('text'); // author wins — not upgraded to select
    expect(cols[0].options).toBeUndefined();
  });

  it('leaves a column untouched when its field is absent from the schema', () => {
    const cols = hydrateColumns([{ name: 'ghost', label: 'Ghost' }] as any, taskSchema, { booleanLabel });
    expect(cols[0].type).toBeUndefined(); // unknown field → grid falls back to text
  });

  it('is a no-op without a schema or columns', () => {
    expect(hydrateColumns([{ name: 'x' }] as any, undefined, { booleanLabel })).toEqual([{ name: 'x' }]);
    expect(hydrateColumns(undefined, taskSchema, { booleanLabel })).toEqual([]);
  });
});

describe('deriveDetail hydrates explicit-but-untyped override columns', () => {
  it('fills widget types on bare author columns instead of passing them through raw', () => {
    const d = deriveDetail('showcase_task', taskSchema, 'showcase_project', {
      booleanLabel,
      relationshipField: 'project',
      columns: [{ name: 'status', label: 'Status' }, { name: 'due_date', label: 'Due' }] as any,
    });
    const byName = Object.fromEntries(d.columns.map((c) => [c.name, c]));
    expect(byName.status.type).toBe('select');
    expect(byName.due_date.type).toBe('date');
    expect(d.columns.map((c) => c.name)).toEqual(['status', 'due_date']); // author set kept
  });
});

// objectstack#41410 (ruling Q2 of 7732150933 on objectstack#41407): the form
// factor is the DECLARED one, else the grid. These replace the smart-default
// pins that picked `form` from the child's shape (a long-text / JSON / address
// field, two or more file-family fields, or more than 8 editable fields).
describe('resolveInlineMode (declared, else grid)', () => {
  const parent = { type: 'master_detail', reference: 'p' };
  const thin = { fields: { name: { type: 'text' }, amount: { type: 'currency' }, parent } };
  const withTextarea = { fields: { name: { type: 'text' }, notes: { type: 'textarea' }, parent } };
  const withJson = { fields: { name: { type: 'text' }, spec: { type: 'json' }, parent } };
  const twoFiles = { fields: { receipt: { type: 'file' }, photo: { type: 'image' }, parent } };
  // Twelve editable business fields — past the retired threshold of eight.
  const twelve = {
    fields: {
      ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}`, { type: 'text' }])),
      parent,
    },
  };
  const shapes = { thin, withTextarea, withJson, twoFiles, twelve };

  it.each(Object.entries(shapes))('a %s child with no declared form factor is a grid', (_name, child) => {
    expect(resolveInlineMode(child, undefined, { relationshipField: 'parent' })).toBe('grid');
  });

  it.each(Object.entries(shapes))("a %s child declaring 'form' is the per-row form", (_name, child) => {
    expect(resolveInlineMode(child, 'form', { relationshipField: 'parent' })).toBe('form');
  });

  it.each(Object.entries(shapes))("a %s child declaring 'grid' is a grid", (_name, child) => {
    expect(resolveInlineMode(child, 'grid', { relationshipField: 'parent' })).toBe('grid');
  });

  it('a boolean the spec refuses reads as undeclared: the grid', () => {
    expect(resolveInlineMode(withTextarea, true, { relationshipField: 'parent' })).toBe('grid');
    expect(resolveInlineMode(withTextarea, false, { relationshipField: 'parent' })).toBe('grid');
  });

  it('deriveDetail draws a placed textarea / twelve-field child as a grid unless its placing group writes form', () => {
    const fk = { type: 'master_detail', reference: 'order' };
    const placing = [{ key: 'lines', label: 'Lines', relatedList: 'order_line', inlineEdit: 'form' }];
    for (const fields of [{ notes: { type: 'textarea' } }, twelve.fields]) {
      const child = { fields: { ...fields, order: fk } };
      expect(deriveDetail('order_line', child, 'order', { booleanLabel }).mode).toBe('grid');
      expect(deriveDetail('order_line', child, 'order', { booleanLabel, parentFieldGroups: placing }).mode).toBe('form');
      // The child FK's `inlineEdit` (retired in spec 19.1.0, objectstack#41414) is not read.
      const stored = { fields: { ...fields, order: { ...fk, inlineEdit: 'form' } } };
      expect(deriveDetail('order_line', stored, 'order', { booleanLabel }).mode).toBe('grid');
    }
  });
});

describe('deriveDetail', () => {
  it('resolves relationshipField + columns from the child schema, and no amountField nobody declared', () => {
    const d = deriveDetail('showcase_task', taskSchema, 'showcase_project', { booleanLabel });
    expect(d.relationshipField).toBe('project');
    expect(d.columns.map((c) => c.name)).toContain('estimate_hours');
    // A currency and a number column are present, and neither is a total:
    // only a placing group's declared `amountField` names one (ruling 7720512413).
    expect(d.amountField).toBeUndefined();
  });

  it('maps a field expression to a read-only computed column, and does not total it undeclared', () => {
    const lineSchema = {
      fields: {
        invoice: { type: 'master_detail', reference: 'inv' },
        product: { type: 'text', label: 'Product', required: true },
        quantity: { type: 'number', label: 'Qty', required: true },
        unit_price: { type: 'currency', label: 'Unit Price' },
        // Normalized CEL envelope, as the server serves it.
        amount: { type: 'currency', label: 'Amount', scale: 2, expression: { dialect: 'cel', source: 'record.quantity * record.unit_price' } },
      },
    };
    const d = deriveDetail('inv_line', lineSchema, 'inv', { booleanLabel });
    const amountCol = d.columns.find((c) => c.name === 'amount')!;
    expect(amountCol.computed).toBe(true);
    expect(amountCol.expr).toBe('record.quantity * record.unit_price');
    expect(amountCol.required).toBe(false); // computed → never user-required
    expect(d.amountField).toBeUndefined(); // a computed column is not a declared total
  });

  it('detects a sort/position field, excludes it from columns, and reports it as sortField', () => {
    const lineSchema = {
      fields: {
        invoice: { type: 'master_detail', reference: 'inv' },
        position: { type: 'number', label: 'Position' },
        product: { type: 'text', label: 'Product', required: true },
        quantity: { type: 'number', label: 'Qty', required: true },
      },
    };
    const d = deriveDetail('inv_line', lineSchema, 'inv', { booleanLabel });
    expect(d.sortField).toBe('position');
    expect(d.columns.map((c) => c.name)).not.toContain('position'); // not user-edited
    expect(d.formFields).not.toContain('position');
    expect(d.columns.map((c) => c.name)).toEqual(['product', 'quantity']);
  });

  it('honors explicit overrides over derived values', () => {
    const d = deriveDetail('showcase_task', taskSchema, 'showcase_project', {
      booleanLabel,
      relationshipField: 'project',
      columns: [{ name: 'title', type: 'text' }],
      amountField: 'budget',
    });
    expect(d.columns).toHaveLength(1);
    expect(d.amountField).toBe('budget');
  });

  it('throws a helpful error when no relationship can be resolved', () => {
    expect(() => deriveDetail('showcase_task', { fields: { title: { type: 'text' } } }, 'showcase_project', { booleanLabel }))
      .toThrow(/could not find a lookup\/master_detail field/i);
  });
});

describe('deriveDetail takes the line-position field from the spec (deriveInlineGridSortField)', () => {
  /** A child with the parent link, the given fields, and one business column. */
  const child = (fields: Record<string, unknown>) => ({
    fields: {
      invoice: { type: 'master_detail', reference: 'inv' },
      ...fields,
      description: { type: 'text', label: 'Description' },
    },
  });
  const sortFieldOf = (schema: ReturnType<typeof child>) => deriveDetail('inv_line', schema, 'inv', { booleanLabel }).sortField;
  /** Number fields whose names read like a position but are not the spec's names. */
  const DECOYS = { order: { type: 'number' }, seq: { type: 'number' }, rank: { type: 'number' }, line: { type: 'number' }, sort_index: { type: 'number' } };

  it.each(['position', 'sort_order', 'sequence', 'line_no', 'line_number', 'sort'])(
    'a child whose only sort-named field is `%s` reads it, the same answer as the spec helper',
    (name) => {
      const schema = child({ ...DECOYS, [name]: { type: 'number' } });
      expect({ renderer: sortFieldOf(schema), spec: deriveInlineGridSortField(schema) }).toEqual({ renderer: name, spec: name });
    },
  );

  it('a child with no sort-named field has no sortField: no decoy is guessed, the same answer as the spec helper', () => {
    const schema = child(DECOYS);
    expect({ renderer: sortFieldOf(schema), spec: deriveInlineGridSortField(schema) }).toEqual({ renderer: undefined, spec: undefined });
  });

  it('the first sort-named field in field order wins', () => {
    expect(sortFieldOf(child({ sequence: { type: 'number' }, position: { type: 'number' } }))).toBe('sequence');
    expect(sortFieldOf(child({ position: { type: 'number' }, sequence: { type: 'number' } }))).toBe('position');
  });

  it('a sort-named field that is no number is a column of the grid and never the position (objectstack#46726)', () => {
    const schema = child({ sequence: { type: 'text', label: 'Sequence' }, sort: { type: 'select', label: 'Sort', options: [] } });
    const detail = deriveDetail('inv_line', schema, 'inv', { booleanLabel });
    expect(detail.sortField).toBeUndefined();
    expect(detail.columns.map((c) => c.name)).toEqual(['sequence', 'sort', 'description']);
    expect(detail.formFields).toEqual(['sequence', 'sort', 'description']);
    expect(sortFieldOf(child({ sequence: { type: 'text' }, position: { type: 'number' } }))).toBe('position');
  });
});

/**
 * objectstack-ai/objectstack#34286 — a column over a `formula` / `summary`
 * child field takes the type its VALUE is declared as, read the way the
 * formula cell reads it (`FormulaCellRenderer`, objectui#11748 /
 * objectui#12111): a summary declaring its currency is money, else the
 * declared `returnType` decides, else the column hydrates as it always has.
 */
describe('hydrateColumns types a formula / summary column by its declared value type (#34286)', () => {
  const lineSchema = {
    name: 'quote_line',
    fields: {
      quote: { type: 'master_detail', reference: 'quote' },
      quantity: { type: 'number', label: 'Quantity' },
      unit_price: { type: 'currency', label: 'Unit price' },
      total_price: { type: 'formula', label: 'Total', expression: 'quantity * unit_price', returnType: 'currency' },
      weight: { type: 'formula', label: 'Weight', expression: 'quantity * 2', returnType: 'number', scale: 1 },
      ships_on: { type: 'formula', label: 'Ships on', expression: 'x', returnType: 'date' },
      is_large: { type: 'formula', label: 'Large', expression: 'x', returnType: 'boolean' },
      line_code: { type: 'formula', label: 'Code', expression: 'x', returnType: 'text' },
      undeclared: { type: 'formula', label: 'Undeclared', expression: 'quantity * unit_price' },
      tax_total: { type: 'summary', label: 'Tax', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
      line_count: { type: 'summary', label: 'Lines' },
    },
  };
  const hydrate = (names: string[]) =>
    Object.fromEntries(hydrateColumns(names.map((name) => ({ name })) as any, lineSchema, { booleanLabel }).map((c) => [c.name, c]));

  it('a formula declaring returnType currency hydrates as a computed currency column', () => {
    expect(hydrate(['total_price']).total_price).toMatchObject({
      type: 'currency',
      label: 'Total',
      computed: true,
      expr: 'quantity * unit_price',
      required: false,
    });
  });

  it('returnType number → number (its scale carried); date → date; boolean → check with the boolean labels; text → text', () => {
    const byName = hydrate(['weight', 'ships_on', 'is_large', 'line_code']);
    expect(byName.weight).toMatchObject({ type: 'number', computed: true, scale: 1 });
    expect(byName.ships_on.type).toBe('date');
    expect(byName.is_large).toMatchObject({
      type: 'boolean',
      options: [{ label: en.common.yes, value: 'true' }, { label: en.common.no, value: 'false' }],
    });
    expect(byName.line_code.type).toBe('text');
  });

  it('a summary declaring its currency hydrates as currency', () => {
    expect(hydrate(['tax_total']).tax_total.type).toBe('currency');
  });

  it('CONTROL — a formula with no returnType, and a summary declaring no currency, hydrate as before (text)', () => {
    const byName = hydrate(['undeclared', 'line_count']);
    expect(byName.undeclared).toMatchObject({ type: 'text', computed: true });
    expect(byName.line_count.type).toBe('text');
  });

  it('CONTROL — an authored type wins over the returnType, and a plain currency field is unchanged', () => {
    const cols = hydrateColumns([{ name: 'total_price', type: 'number' }, { name: 'unit_price' }] as any, lineSchema, { booleanLabel });
    expect(cols[0].type).toBe('number');
    expect(cols[0].computed).toBeUndefined(); // an authored column is returned as written
    expect(cols[1].type).toBe('currency');
  });
});

describe('people, multi-select, tags, check and rating columns take their extras from the child field (objectstack#36043)', () => {
  const lineSchema = {
    name: 'task_line',
    fields: {
      task: { type: 'master_detail', reference: 'task' },
      assignee: { type: 'user', label: 'Assignee' },
      watchers: { type: 'user', label: 'Watchers', multiple: true },
      colors: { type: 'multiselect', label: 'Colors', options: [{ label: 'Red', value: 'red' }, 'green'] },
      sizes: { type: 'checkboxes', label: 'Sizes', options: [{ label: 'S', value: 's' }] },
      labels: { type: 'tags', label: 'Labels' },
      topics: { type: 'tags', label: 'Topics', options: ['ops', 'sales'] },
      done: { type: 'boolean', label: 'Done' },
      score: { type: 'rating', label: 'Score' },
      stars: { type: 'rating', label: 'Stars', max: 10 },
      title: { type: 'text', label: 'Title' },
    },
  };
  const derived = () => Object.fromEntries(deriveColumns(lineSchema, { booleanLabel, relationshipField: 'task', maxColumns: 0 }).map((c) => [c.name, c]));
  const hydrated = (names: string[]) =>
    Object.fromEntries(hydrateColumns(names.map((name) => ({ name })) as any, lineSchema, { booleanLabel }).map((c) => [c.name, c]));

  it('a people column carries `multiple` only from a multi-person field', () => {
    for (const byName of [derived(), hydrated(['assignee', 'watchers'])]) {
      expect(byName.assignee).toEqual({ name: 'assignee', label: 'Assignee', type: 'user', required: false });
      expect(byName.watchers).toMatchObject({ type: 'user', multiple: true });
    }
  });

  it('a lookup column carries `multiple` only from a field that holds several records (objectstack#45957)', () => {
    const child = { name: 'task_line', fields: { product: { type: 'lookup', reference: 'product' }, products: { type: 'lookup', reference: 'product', multiple: true } } };
    for (const cols of [deriveColumns(child, { booleanLabel }), hydrateColumns([{ name: 'product' }, { name: 'products' }] as any, child, { booleanLabel })]) {
      expect(cols[0]).not.toHaveProperty('multiple');
      expect(cols[1]).toMatchObject({ type: 'lookup', reference: 'product', multiple: true });
    }
    // The column's own word is kept.
    expect(hydrateColumns([{ name: 'products', multiple: false }] as any, child, { booleanLabel })[0].multiple).toBe(false);
  });

  it('multi-select and checkboxes columns carry their options; a tags column carries none, even from a field that declares some', () => {
    for (const byName of [derived(), hydrated(['colors', 'sizes', 'labels', 'topics'])]) {
      expect(byName.colors).toMatchObject({ type: 'multiselect', options: [{ label: 'Red', value: 'red' }, { label: 'green', value: 'green' }] });
      expect(byName.sizes).toMatchObject({ type: 'multiselect', options: [{ label: 'S', value: 's' }] });
      expect(byName.labels).toEqual({ name: 'labels', label: 'Labels', type: 'tags', required: false });
      // The tags cell reads no option list (TagsField offers the tags it holds
      // plus free text), so a carried list would be a promise nothing keeps.
      expect(byName.topics).toEqual({ name: 'topics', label: 'Topics', type: 'tags', required: false });
    }
  });

  it('a check column carries the two words its cell reads as', () => {
    for (const byName of [derived(), hydrated(['done'])]) {
      expect(byName.done).toMatchObject({
        type: 'boolean',
        options: [{ label: en.common.yes, value: 'true' }, { label: en.common.no, value: 'false' }],
      });
    }
  });

  it("a rating column carries the field's `max`, and none when the field declares none (the cell draws 5)", () => {
    for (const byName of [derived(), hydrated(['score', 'stars'])]) {
      expect(byName.score).toEqual({ name: 'score', label: 'Score', type: 'rating', required: false });
      expect(byName.stars).toMatchObject({ type: 'rating', max: 10 });
    }
  });

  it('CONTROL: an authored column keeps its own type and extras, a select over a boolean field included', () => {
    const cols = hydrateColumns(
      [
        { name: 'done', type: 'select', options: [{ label: 'On', value: 'true' }] },
        { name: 'stars', type: 'rating', max: 3 },
      ] as any,
      lineSchema,
      { booleanLabel },
    );
    expect(cols[0]).toEqual({ name: 'done', type: 'select', options: [{ label: 'On', value: 'true' }] });
    expect(cols[1]).toEqual({ name: 'stars', type: 'rating', max: 3 });
  });
});

describe('line-item columns and the hand lock (#36806)', () => {
  it('skips a uiReadonly child field and carries a uiReadonlyWhen one onto its column', () => {
    const schema = {
      name: 'line',
      fields: {
        parent: { type: 'master_detail', reference: 'order' },
        product: { type: 'text', label: 'Product' },
        status: { type: 'text', label: 'Status', uiReadonly: true },
        qty: { type: 'number', label: 'Qty', uiReadonlyWhen: "parent.status != 'draft'" },
      },
    };
    const cols = deriveColumns(schema, { booleanLabel, relationshipField: 'parent' });
    const byName = Object.fromEntries(cols.map((c) => [c.name, c]));
    expect(byName.status).toBeUndefined();
    expect((byName.qty as { uiReadonlyWhen?: unknown }).uiReadonlyWhen).toBe("parent.status != 'draft'");
    expect((byName.product as { uiReadonlyWhen?: unknown }).uiReadonlyWhen).toBeUndefined();
    // An authored column list keeps the predicate too (the hydrate path).
    const hydrated = hydrateColumns([{ name: 'qty' }], schema, { booleanLabel });
    expect((hydrated[0] as { uiReadonlyWhen?: unknown }).uiReadonlyWhen).toBe("parent.status != 'draft'");
  });

  // REWORK S3(a): an AUTHORED column over a `uiReadonly` child field, typed
  // or not, carries the lock — no server strip stands behind the hand lock.
  it('an authored column over a uiReadonly child field carries the lock, typed or untyped', () => {
    const schema = {
      name: 'line',
      fields: {
        status: { type: 'text', label: 'Status', uiReadonly: true },
        qty: { type: 'number', label: 'Qty', uiReadonlyWhen: "record.status != 'draft'" },
        note: { type: 'text', label: 'Note' },
      },
    };
    const [untyped, typed, typedWhen, plain] = hydrateColumns(
      [{ name: 'status' }, { name: 'status', type: 'text' }, { name: 'qty', type: 'number' }, { name: 'note' }],
      schema,
      { booleanLabel },
    ) as Array<{ uiReadonly?: boolean; uiReadonlyWhen?: unknown }>;
    expect(untyped!.uiReadonly).toBe(true);
    expect(typed!.uiReadonly).toBe(true);
    expect(typedWhen!.uiReadonlyWhen).toBe("record.status != 'draft'");
    expect(plain!.uiReadonly).toBeUndefined();
    expect(plain!.uiReadonlyWhen).toBeUndefined();
  });
});

// Ruling 7720512413: a totals line is drawn only where the metadata declares
// one (the placing group's `amountField` — the child FK's `inlineAmountField`
// before spec 19.1.0, objectstack#41414 — or a page `subforms[].amountField`
// handed in as the `amountField` override). Nothing is derived from columns.
describe('deriveDetail draws a total only where it is declared', () => {
  const lineSchema = (fk: Record<string, unknown> = {}) => ({
    fields: {
      invoice: { type: 'master_detail', reference: 'inv', ...fk },
      product: { type: 'text', label: 'Product', required: true },
      quantity: { type: 'number', label: 'Qty' },
      unit_price: { type: 'currency', label: 'Unit Price' },
      // A column whose NAME reads as a total.
      amount: { type: 'currency', label: 'Amount' },
      // A computed numeric column.
      line_total: { type: 'currency', label: 'Line Total', expression: { dialect: 'cel', source: 'record.quantity * record.unit_price' } },
    },
  });

  it('no declaration: no amountField, though currency, amount-named and computed columns are present', () => {
    const d = deriveDetail('inv_line', lineSchema(), 'inv', { booleanLabel });
    const byName = new Map(d.columns.map((c) => [c.name, c]));
    // The bait is really there: a currency column, an `amount` column and a computed one.
    expect(byName.get('unit_price')?.type).toBe('currency');
    expect(byName.has('amount')).toBe(true);
    expect(byName.get('line_total')?.computed).toBe(true);
    expect(d.amountField).toBeUndefined();
  });

  it('no declaration with authored columns: still no amountField', () => {
    const d = deriveDetail('inv_line', lineSchema(), 'inv', {
      booleanLabel,
      relationshipField: 'invoice',
      columns: [{ name: 'quantity' }, { name: 'amount' }] as any,
    });
    expect(d.amountField).toBeUndefined();
  });

  const placing = [{ key: 'lines', label: 'Lines', relatedList: 'inv_line', amountField: 'unit_price' }];

  it("the placing group's amountField is the total, on the derived and the authored-columns paths", () => {
    const schema = lineSchema();
    expect(deriveDetail('inv_line', schema, 'inv', { booleanLabel, parentFieldGroups: placing }).amountField).toBe('unit_price');
    expect(deriveDetail('inv_line', schema, 'inv', {
      booleanLabel,
      relationshipField: 'invoice',
      columns: [{ name: 'unit_price' }] as any,
      parentFieldGroups: placing,
    }).amountField).toBe('unit_price');
  });

  it("a stored FK inlineAmountField (retired in spec 19.1.0, objectstack#41414) is not read", () => {
    expect(deriveDetail('inv_line', lineSchema({ inlineAmountField: 'unit_price' }), 'inv', { booleanLabel }).amountField).toBeUndefined();
  });

  it('a declared amountField override (a page subforms entry) wins over the group declaration', () => {
    const d = deriveDetail('inv_line', lineSchema(), 'inv', { booleanLabel, amountField: 'amount', parentFieldGroups: placing });
    expect(d.amountField).toBe('amount');
    expect(deriveDetail('inv_line', lineSchema(), 'inv', { booleanLabel, amountField: 'line_total' }).amountField).toBe('line_total');
  });
});

describe('placingGroupOverrides — the placing group\'s form factor and totals column (objectstack#41414)', () => {
  const lineSchema = (fk: Record<string, unknown> = {}) => ({
    fields: {
      invoice: { type: 'master_detail', reference: 'inv', ...fk },
      product: { type: 'text', label: 'Product' },
      unit_price: { type: 'currency', label: 'Unit Price' },
      amount: { type: 'currency', label: 'Amount' },
    },
  });
  const groups = [
    { key: 'basic', label: 'Basic', fields: ['customer'] },
    { key: 'lines', label: 'Lines', relatedList: 'inv_line', inlineEdit: 'form', amountField: 'amount' },
  ];

  it('reads the first group placing child.field: a bare child name or object.field', () => {
    expect(placingGroupOverrides(groups, 'inv_line', 'invoice')).toEqual({ inlineEdit: 'form', amountField: 'amount' });
    const byField = [{ key: 'lines', relatedList: 'inv_line.invoice', amountField: 'amount' }];
    expect(placingGroupOverrides(byField, 'inv_line', 'invoice')).toEqual({ amountField: 'amount' });
    expect(placingGroupOverrides(byField, 'inv_line', 'other_fk')).toEqual({});
  });

  it('returns only declared values: no group, or a group declaring neither, gives nothing', () => {
    expect(placingGroupOverrides(undefined, 'inv_line', 'invoice')).toEqual({});
    expect(placingGroupOverrides([{ key: 'lines', relatedList: 'inv_line' }], 'inv_line', 'invoice')).toEqual({});
    expect(placingGroupOverrides([{ key: 'lines', relatedList: 'inv_line', inlineEdit: true, amountField: '' }], 'inv_line', 'invoice')).toEqual({});
  });

  it('as deriveDetail overrides, the group answers, and a stored FK inlineEdit / inlineAmountField is not read', () => {
    const d = deriveDetail('inv_line', lineSchema({ inlineEdit: 'grid', inlineAmountField: 'unit_price' }), 'inv', {
      booleanLabel,
      relationshipField: 'invoice',
      parentFieldGroups: groups,
    });
    expect(d.mode).toBe('form');
    expect(d.amountField).toBe('amount');
  });

  it('a key the group leaves out is absent: the grid, and no total', () => {
    const d = deriveDetail('inv_line', lineSchema({ inlineEdit: 'form', inlineAmountField: 'unit_price' }), 'inv', {
      booleanLabel,
      relationshipField: 'invoice',
      parentFieldGroups: [{ key: 'lines', relatedList: 'inv_line' }],
    });
    expect(d.mode).toBe('grid');
    expect(d.amountField).toBeUndefined();
  });
});
