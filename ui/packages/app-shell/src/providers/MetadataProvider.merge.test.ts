// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { mergeViewsIntoObjects } from './MetadataProvider';
import { resolveRecordFormModalLayout } from '../utils/recordFormNavigation';

/**
 * `mergeViewsIntoObjects` folds the `view` metadata type into object
 * definitions. The backend returns BOTH expanded first-class ViewItems
 * (`{ name: '<obj>.<key>', object, viewKind, config }`, ADR-0017) AND the
 * aggregated container. A view is a list since `@objectstack/spec` 19
 * (ADR-0159 D7: a form is a `form` item, and the `view` read serves lists
 * only), so these tests pin that the merge routes lists into the list-view
 * switcher (`objectDef.listViews`) and merges no form from a `view`.
 */
describe('mergeViewsIntoObjects', () => {
  const objects = [{ name: 'crm_activity', fields: {} }];

  // The crm_activity view set, as the framework expands it (examples/app-crm).
  const listAll = {
    name: 'crm_activity.all',
    object: 'crm_activity',
    viewKind: 'list',
    isDefault: true,
    label: 'All Activities',
    config: { type: 'grid', data: { object: 'crm_activity' }, columns: [{ field: 'subject' }] },
  };
  const listCalendar = {
    name: 'crm_activity.calendar',
    object: 'crm_activity',
    viewKind: 'list',
    label: 'Activity Calendar',
    config: { type: 'calendar', data: { object: 'crm_activity' }, calendar: { startDateField: 'due_date' } },
  };
  // A row of the retired form family: no `view` read serves one any more. It
  // is handed in here to pin what the merge does with it.
  const formDefault = {
    name: 'crm_activity.default',
    object: 'crm_activity',
    viewKind: 'form',
    label: 'Activity',
    config: { type: 'simple', sections: [{ label: 'Details', fields: [{ field: 'subject' }] }] },
  };

  it('a row of the retired form family reaches no list switcher, and no form is merged from it', () => {
    const [obj] = mergeViewsIntoObjects(objects, [listAll, listCalendar, formDefault]);
    // List views populate the switcher…
    expect(Object.keys(obj.listViews).sort()).toEqual(['crm_activity.all', 'crm_activity.calendar']);
    // …and the form row is NOT among them.
    expect(obj.listViews['crm_activity.default']).toBeUndefined();
    // Nor is it merged anywhere else: a form is a `form` item, read by name.
    expect(obj).not.toHaveProperty('formViews');
    expect(obj).not.toHaveProperty('form');
  });

  it('flattens `config` to the renderer shape and preserves type/label/isDefault', () => {
    const [obj] = mergeViewsIntoObjects(objects, [listAll, listCalendar, formDefault]);
    const calendar = obj.listViews['crm_activity.calendar'];
    expect(calendar.type).toBe('calendar'); // type comes from config, not defaulted to grid
    expect(calendar.calendar.startDateField).toBe('due_date');
    expect(calendar.label).toBe('Activity Calendar');
    // The default list becomes the promoted primary, with a `name` that matches
    // its listViews key so ObjectView's primary-promotion dedups instead of
    // appending a duplicate tab.
    expect(obj.list.name).toBe('crm_activity.all');
    expect(obj.listViews['crm_activity.all'].isDefault).toBe(true);
  });

  describe('which list comes first, the one that opens when none is the default (objectstack#45030)', () => {
    // A platform object declares its lists inline; an app adds one of its own.
    const platform = { name: 'sys_approval_request', fields: {}, listViews: { all_requests: { label: 'All' }, my_pending: { label: 'Mine' } } };
    const added = (isDefault?: boolean) => ({
      name: 'sys_approval_request.closed', object: 'sys_approval_request', viewKind: 'list', label: 'Closed', isDefault, config: { type: 'grid' },
    });

    it('with no default list, the object keeps its own lists ahead of the added one', () => {
      const [obj] = mergeViewsIntoObjects([platform], [added()]);
      expect(Object.keys(obj.listViews)).toEqual(['all_requests', 'my_pending', 'sys_approval_request.closed']);
      expect(obj).not.toHaveProperty('list');
    });

    it('with a default list, the order and the primary list are as before', () => {
      const [obj] = mergeViewsIntoObjects([platform], [added(true)]);
      expect(Object.keys(obj.listViews)).toEqual(['sys_approval_request.closed', 'all_requests', 'my_pending']);
      expect(obj.list.name).toBe('sys_approval_request.closed');
    });
  });

  it('skips the legacy aggregated container when expanded ViewItems exist', () => {
    const container = {
      name: 'crm_activity',
      list: { type: 'grid', columns: [{ field: 'subject' }] },
      listViews: { all: { type: 'grid' } },
      formViews: { default: { type: 'simple' } },
    };
    const [obj] = mergeViewsIntoObjects(objects, [listAll, listCalendar, formDefault, container]);
    // Only the two list ViewItems. Both gates key by the same canonical
    // `<obj>.<key>` identity now (objectui#3770), so the container can no longer
    // double-list them under short keys — but it still MUST be skipped: its own
    // `list` is structurally distinct from `listViews.all`, so expanding it would
    // add a third `crm_activity.default` list tab, and the ViewItem rows are the
    // authoritative ones the runtime heals personalization onto.
    expect(Object.keys(obj.listViews).sort()).toEqual(['crm_activity.all', 'crm_activity.calendar']);
  });

  /**
   * Container gate (objectui#3770). A stack-packaged container is served
   * UNEXPANDED, so this merge asks the spec's composer (`expandServedViewContainer`)
   * for each view's runtime identity instead of deriving one. The previous derivation was
   * `list.name || 'list'` — a spelling no producer emits, which is why the
   * default list's translation key never resolved (the composer, the framework
   * loader and the i18n extractor all say `<object>.default`).
   */
  describe('aggregated container — identities come from the view composer', () => {
    it('keys an unnamed default list by the composer identity `<object>.default`', () => {
      const container = {
        name: 'crm_activity',
        // No `name` — the default `list` implicitly claims `<object>.default`.
        list: { label: 'All Activities', type: 'grid', columns: [{ field: 'subject' }] },
        listViews: { calendar: { type: 'calendar' } },
      };
      const [obj] = mergeViewsIntoObjects(objects, [container]);
      expect(Object.keys(obj.listViews).sort()).toEqual([
        'crm_activity.calendar',
        'crm_activity.default',
      ]);
      // The retired dialect must be gone, not merely joined by the new key.
      expect(obj.listViews.list).toBeUndefined();
      // `name` is stamped so ObjectView's `view.name || view.id` — the argument
      // `viewLabel` translates by — carries the composer identity.
      expect(obj.list.name).toBe('crm_activity.default');
      expect(obj.listViews['crm_activity.default'].isDefault).toBe(true);
      expect(obj.listViews['crm_activity.default'].columns).toEqual([{ field: 'subject' }]);
    });

    it('honors an author-supplied `list.name` as the key', () => {
      const container = {
        name: 'crm_activity',
        list: { name: 'my_list', type: 'grid', columns: [{ field: 'subject' }] },
      };
      const [obj] = mergeViewsIntoObjects(objects, [container]);
      expect(Object.keys(obj.listViews)).toEqual(['crm_activity.my_list']);
      expect(obj.list.name).toBe('crm_activity.my_list');
    });

    it('folds a `listViews` entry that merely restates `list` into ONE view', () => {
      // The composer dedups by structural signature: `listViews.all` restating
      // the default `list` collapses into `crm_activity.all`, which is then the
      // default. Deriving the id locally could not know that — it would emit a
      // second tab for the same view.
      const restated = { type: 'grid', label: 'All', columns: [{ field: 'subject' }] };
      const container = {
        name: 'crm_activity',
        list: restated,
        listViews: { all: { ...restated } },
      };
      const [obj] = mergeViewsIntoObjects(objects, [container]);
      expect(Object.keys(obj.listViews)).toEqual(['crm_activity.all']);
      expect(obj.list.name).toBe('crm_activity.all');
      expect(obj.listViews['crm_activity.all'].isDefault).toBe(true);
    });

    // ADR-0159 D7: `form` and `formViews` are tombstones on the container, so
    // no authored container carries them. A stored row written before
    // protocol 19 still can, and the merge reads the SERVED expansion of it:
    // its lists, and nothing of its forms.
    it('a stored container that still names `formViews` contributes its lists only', () => {
      const container = {
        name: 'crm_activity',
        list: { type: 'grid', columns: [{ field: 'subject' }] },
        formViews: { compact: { type: 'simple' } },
      };
      const [obj] = mergeViewsIntoObjects(objects, [container]);
      expect(obj).not.toHaveProperty('formViews');
      expect(obj.listViews['crm_activity.compact']).toBeUndefined();
      // …and the list family is untouched by the form entry.
      expect(Object.keys(obj.listViews)).toEqual(['crm_activity.default']);
    });

    it('a stored container that still names `form` merges no `.form`, and no named form beside it', () => {
      const container = {
        name: 'crm_activity',
        list: { type: 'grid', columns: [{ field: 'subject' }] },
        form: { type: 'simple', label: 'Activity', sections: [{ name: 'details', label: 'Details', fields: [{ field: 'subject' }] }] },
        formViews: { quick: { type: 'simple', label: 'Quick log', sections: [{ name: 'quick', label: 'Quick', fields: [{ field: 'subject' }] }] } },
      };
      const [obj] = mergeViewsIntoObjects(objects, [container]);
      expect(obj).not.toHaveProperty('form');
      expect(obj).not.toHaveProperty('formViews');
      expect(Object.keys(obj.listViews)).toEqual(['crm_activity.default']);
      expect(obj.list.name).toBe('crm_activity.default');
    });

    it('a stored container that names forms only merges nothing onto its object', () => {
      const container = {
        name: 'crm_activity',
        form: { type: 'simple', sections: [{ name: 'details', fields: [{ field: 'subject' }] }] },
      };
      const [obj] = mergeViewsIntoObjects(objects, [container]);
      expect(obj).not.toHaveProperty('form');
      expect(obj).not.toHaveProperty('formViews');
      expect(obj.listViews).toEqual({});
      expect(obj).not.toHaveProperty('list');
    });
  });
});

/**
 * No form is merged from a `view` (ADR-0159 D7).
 *
 * Until `@objectstack/spec` 19 a `view` read served form rows
 * (`viewKind: 'form'`), and this merge put them on their object as
 * `.formViews`, the default one as `.form` (objectui#11539). A form is now a
 * `form` item: the `view` read serves lists only, and the console reads a form
 * by its name through `/meta/form`. So a form row handed in here, in any
 * arrival order and default or not, is merged nowhere, and the object's lists
 * are what they are without it.
 *
 * Fixtures are `view` rows in the shape the expansion emitted before the
 * major (`{ name, object, viewKind, label, config, order, scope, isDefault? }`).
 */
describe('mergeViewsIntoObjects — no form is merged from a view (ADR-0159 D7)', () => {
  const row = (object: string, key: string, viewKind: 'list' | 'form', config: Record<string, any>, extra: Record<string, any> = {}) => ({
    name: `${object}.${key}`,
    object,
    viewKind,
    label: config.label,
    config,
    scope: 'package',
    ...extra,
  });

  // `showcase_inquiry`: a default list, a named list, and ONE named form row,
  // a public contact-us form.
  const inquiryData = { provider: 'object', object: 'showcase_inquiry' };
  const inquiryRows = [
    row('showcase_inquiry', 'triage', 'list', { type: 'grid', label: 'Inquiry Triage', data: inquiryData, columns: [{ field: 'name' }] }, { order: 0 }),
    row('showcase_inquiry', 'default', 'list', { type: 'grid', label: 'Inquiries', data: inquiryData, columns: [{ field: 'name' }] }, { order: 1, isDefault: true }),
    row('showcase_inquiry', 'contact', 'form', {
      type: 'simple',
      data: inquiryData,
      sections: [{ name: 'tell_us_about_yourself', label: 'Tell us about yourself', fields: [{ field: 'name' }, { field: 'email' }] }],
      sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/contact-us' },
    }, { order: 2 }),
  ];

  // `crm_lead`: a named form row, then a default form row.
  const leadData = { provider: 'object', object: 'crm_lead' };
  const leadWebToLead = row('crm_lead', 'web_to_lead', 'form', {
    type: 'simple',
    data: leadData,
    sections: [{ name: 'contact_us', label: 'Contact us', fields: [{ field: 'name' }] }],
    sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/contact-us' },
  }, { order: 2 });
  const leadForm = row('crm_lead', 'form', 'form', {
    type: 'simple',
    sections: [{ name: 'lead_information', label: 'Lead Information', fields: [{ field: 'name' }] }],
  }, { order: 3, isDefault: true });

  // `showcase_contact`: a named `create` form row, then a default form row.
  const contactCreate = row('showcase_contact', 'create', 'form', {
    type: 'simple',
    sections: [{ name: 'quick', label: 'Quick add', fields: [{ field: 'first_name' }] }],
  }, { order: 1 });
  const contactForm = row('showcase_contact', 'form', 'form', {
    type: 'simple',
    sections: [{ name: 'identity', label: 'Identity', fields: [{ field: 'first_name' }] }],
  }, { order: 2, isDefault: true });

  const objects = [
    { name: 'showcase_inquiry', fields: {} },
    { name: 'crm_lead', fields: {} },
    { name: 'showcase_contact', fields: {} },
  ];
  const byName = (merged: any[], name: string) => merged.find((o) => o.name === name);

  it('a named form row beside lists (`showcase_inquiry`) is merged nowhere; the lists keep their own default', () => {
    const inquiry = byName(mergeViewsIntoObjects(objects, inquiryRows), 'showcase_inquiry');
    expect(inquiry).not.toHaveProperty('form');
    expect(inquiry).not.toHaveProperty('formViews');
    expect(Object.keys(inquiry.listViews).sort()).toEqual(['showcase_inquiry.default', 'showcase_inquiry.triage']);
    expect(inquiry.list.name).toBe('showcase_inquiry.default');
  });

  it('create and edit take no layout from any form row of `showcase_inquiry` (objectstack-ai/objectstack#36425)', () => {
    const inquiry = byName(mergeViewsIntoObjects(objects, inquiryRows), 'showcase_inquiry');
    expect(inquiry.form ?? inquiry.formViews?.default).toBeUndefined();
    // The New/Edit dialog (AppContent, `useActionModal`) reads no form at
    // all: the same answer as an object that declares none.
    expect(resolveRecordFormModalLayout(inquiry, 'auto')).toEqual({});
    expect(resolveRecordFormModalLayout(inquiry, 'auto'))
      .toEqual(resolveRecordFormModalLayout({ name: 'showcase_inquiry' } as any, 'auto'));
  });

  it('a default form row is not `.form`, whichever side of a named form row it arrives on (`crm_lead`)', () => {
    for (const rows of [[leadWebToLead, leadForm], [leadForm, leadWebToLead]]) {
      const lead = byName(mergeViewsIntoObjects(objects, rows), 'crm_lead');
      // No view item is bound to it, so the object is what it was.
      expect(lead).toEqual({ name: 'crm_lead', fields: {} });
    }
  });

  it('`showcase_contact` gets no form from its two form rows, in either order', () => {
    for (const rows of [[contactCreate, contactForm], [contactForm, contactCreate]]) {
      const contact = byName(mergeViewsIntoObjects(objects, rows), 'showcase_contact');
      expect(contact).toEqual({ name: 'showcase_contact', fields: {} });
    }
  });

  it('form rows alone do not hide the object\'s container: its lists still merge', () => {
    // A form row is no view item, so it does not make the container beside it
    // read as already expanded.
    const container = { name: 'crm_lead', list: { type: 'grid', columns: [{ field: 'name' }] } };
    const lead = byName(mergeViewsIntoObjects(objects, [leadForm, leadWebToLead, container]), 'crm_lead');
    expect(Object.keys(lead.listViews)).toEqual(['crm_lead.default']);
    expect(lead.list.name).toBe('crm_lead.default');
    expect(lead).not.toHaveProperty('form');
  });
});

import { attachInlineSubforms } from './MetadataProvider';

describe('attachInlineSubforms — a parent field group places the child (objectstack#35889)', () => {
  // Maintainer ruling B on objectstack#35889 (「明细表应该改成指看分组的定义了」):
  // the parent's form inlines a child exactly where one of the PARENT's field
  // groups names it; the FK's `inlineEdit` only picks the form factor.
  const objects = [
    {
      name: 'invoice',
      fields: { number: { type: 'text' } },
      fieldGroups: [{ key: 'main', label: 'Main' }, { key: 'lines', relatedList: 'invoice_line' }, { key: 'parts', relatedList: 'invoice_part.invoice' }],
    },
    {
      name: 'invoice_line',
      fields: {
        amount: { type: 'number' },
        invoice: { type: 'master_detail', reference: 'invoice', inlineEdit: 'grid' },
      },
    },
    {
      name: 'invoice_part',
      // placed by a group, no inlineEdit → inlined, the form factor picked by shape
      fields: { qty: { type: 'number' }, invoice: { type: 'master_detail', reference: 'invoice' } },
    },
    {
      name: 'invoice_note',
      // inlineEdit but NO group names it → must NOT be inlined
      fields: { body: { type: 'text' }, invoice: { type: 'master_detail', reference: 'invoice', inlineEdit: true } },
    },
    {
      name: 'comment',
      // master_detail, no group, no inlineEdit → must NOT be inlined
      fields: { body: { type: 'text' }, invoice: { type: 'master_detail', reference: 'invoice' } },
    },
  ];

  it('sets the children a parent group names on the parent as groupSubforms, inlineEdit picking the form factor', () => {
    const out = attachInlineSubforms(objects);
    const invoice = out.find((o) => o.name === 'invoice')!;
    expect(invoice.groupSubforms).toHaveLength(2);
    expect(invoice.groupSubforms?.[0]).toMatchObject({
      childObject: 'invoice_line',
      relationshipField: 'invoice',
      inlineMode: 'grid',
    });
    // objectstack#41414 — the heading is the placing group's label (collectionHeading); no FK title rides the entry.
    expect(invoice.groupSubforms?.[0]).not.toHaveProperty('title');
    expect(invoice.groupSubforms?.[1]).toMatchObject({ childObject: 'invoice_part', relationshipField: 'invoice' });
    expect(['grid', 'form']).toContain(invoice.groupSubforms?.[1]?.inlineMode);
  });

  it('does not inline a child no parent group names, inlineEdit or not', () => {
    const out = attachInlineSubforms(objects);
    const invoice = out.find((o) => o.name === 'invoice')!;
    const children = (invoice.groupSubforms ?? []).map((s: any) => s.childObject);
    expect(children).not.toContain('comment');
    expect(children).not.toContain('invoice_note');
  });

  it('does not inline a child whose FK suppresses its related list (relatedList: false), even when a group names it', () => {
    const out = attachInlineSubforms([
      { name: 'order', fields: { number: { type: 'text' } }, fieldGroups: [{ key: 'lines', relatedList: 'order_line' }] },
      { name: 'order_line', fields: { order: { type: 'master_detail', reference: 'order', relatedList: false } } },
    ]);
    expect(out.find((o) => o.name === 'order')!.groupSubforms).toBeUndefined();
  });

  it('reads no internal form view: an explicit form.subforms neither overrides nor joins the derived list (objectstack-ai/objectstack#36425)', () => {
    const explicit = [{ childObject: 'invoice_line', columns: [{ name: 'amount' }] }, { childObject: 'form_only' }];
    const withExplicit = objects.map((o) =>
      o.name === 'invoice' ? { ...o, form: { type: 'simple', subforms: explicit } } : o,
    );
    const out = attachInlineSubforms(withExplicit);
    const invoice = out.find((o) => o.name === 'invoice')!;
    expect(invoice.groupSubforms.map((s: any) => s.childObject)).toEqual(['invoice_line', 'invoice_part']);
    expect(invoice.groupSubforms[0].columns).toBeUndefined();
    // The authored form view is left as it was: inert, not rewritten.
    expect(invoice.form.subforms).toBe(explicit);
  });

  it('returns objects unchanged when no field group places a child', () => {
    const plain = [{ name: 'a', fields: { x: { type: 'text' } } }];
    expect(attachInlineSubforms(plain)).toBe(plain);
  });

  it('resolves the parent from `reference` alone — a raw `reference_to` def names none (objectui#11070 round 4)', () => {
    // `reference` is the only target spelling ObjectUI reads. Every object
    // item reaches this function through the provider's ingestion pass, which
    // folds a legacy `reference_to` onto `reference` first, so a RAW
    // `reference_to`-only def (the second child here) is one no served object
    // can be, and it resolves no parent.
    const out = attachInlineSubforms([
      { name: 'order', fields: { number: { type: 'text' } }, fieldGroups: [{ key: 'lines', relatedList: 'order_line' }, { key: 'notes', relatedList: 'order_note' }] },
      {
        name: 'order_line',
        fields: {
          qty: { type: 'number' },
          order: { type: 'master_detail', reference: 'order', inlineEdit: true },
        },
      },
      {
        name: 'order_note',
        fields: {
          order: { type: 'master_detail', reference_to: 'order', inlineEdit: true },
        },
      },
    ]);
    const order = out.find((o) => o.name === 'order')!;
    expect(order.groupSubforms).toHaveLength(1);
    expect(order.groupSubforms?.[0]).toMatchObject({
      childObject: 'order_line',
      relationshipField: 'order',
    });
  });
});

describe('attachInlineSubforms — the placing group\'s initialRows (objectstack#41374)', () => {
  const child = (name: string) => ({ name, fields: { qty: { type: 'number' }, order: { type: 'master_detail', reference: 'order' } } });

  it('hands the placing group\'s count to the collection as initialRows', () => {
    const out = attachInlineSubforms([
      { name: 'order', fields: {}, fieldGroups: [{ key: 'lines', relatedList: 'order_line', initialRows: 2 }, { key: 'notes', relatedList: 'order_note' }] },
      child('order_line'),
      child('order_note'),
    ]);
    const subforms = out.find((o) => o.name === 'order')!.groupSubforms;
    expect(subforms.map((s: any) => [s.childObject, s.initialRows])).toEqual([['order_line', 2], ['order_note', undefined]]);
    // A group that declares none puts no key on its collection.
    expect('initialRows' in subforms[1]).toBe(false);
  });

  it('reads the group that places the FK: object.field names one relationship', () => {
    const out = attachInlineSubforms([
      { name: 'order', fields: {}, fieldGroups: [{ key: 'lines', relatedList: 'order_line.order', initialRows: 1 }] },
      child('order_line'),
    ]);
    expect(out.find((o) => o.name === 'order')!.groupSubforms[0]).toMatchObject({ childObject: 'order_line', initialRows: 1 });
  });
});

describe('attachInlineSubforms — the placing group alone carries the grid keys (objectstack#41414)', () => {
  const fk = (extra: Record<string, unknown> = {}) => ({ type: 'master_detail', reference: 'order', ...extra });
  const childWith = (extra: Record<string, unknown> = {}) => ({
    name: 'order_line',
    fields: { product: { type: 'text' }, qty: { type: 'number' }, amount: { type: 'currency' }, order: fk(extra) },
  });
  const parent = (group: Record<string, unknown>) => ({ name: 'order', fields: {}, fieldGroups: [{ key: 'lines', relatedList: 'order_line', ...group }] });
  const entryOf = (objects: any[]) => attachInlineSubforms(objects).find((o) => o.name === 'order')!.groupSubforms[0];

  it('reads formColumns, inlineEdit and amountField off the placing group', () => {
    const entry = entryOf([
      parent({ formColumns: [{ name: 'product' }, { name: 'qty' }], inlineEdit: 'form', amountField: 'amount' }),
      childWith(),
    ]);
    expect(entry).toMatchObject({ columns: [{ name: 'product' }, { name: 'qty' }], inlineMode: 'form', amountField: 'amount' });
  });

  it('a stored FK inlineColumns, inlineEdit and inlineAmountField (retired in spec 19.1.0) are not read beside the group', () => {
    const entry = entryOf([
      parent({ formColumns: [{ name: 'product' }], inlineEdit: 'grid', amountField: 'amount' }),
      childWith({ inlineColumns: [{ name: 'qty' }], inlineEdit: 'form', inlineAmountField: 'qty' }),
    ]);
    expect(entry).toMatchObject({ columns: [{ name: 'product' }], inlineMode: 'grid', amountField: 'amount' });
  });

  it('a key the group leaves out is absent: a stored FK value does not fill it', () => {
    const entry = entryOf([
      parent({ amountField: 'amount' }),
      childWith({ inlineColumns: [{ name: 'qty' }], inlineEdit: 'form' }),
    ]);
    expect(entry).toMatchObject({ inlineMode: 'grid', amountField: 'amount' });
    expect('columns' in entry).toBe(false);
  });

  it('with neither declared: the grid, derived columns and no total', () => {
    const entry = entryOf([parent({}), childWith()]);
    expect(entry.inlineMode).toBe('grid');
    expect('columns' in entry).toBe(false);
    expect('amountField' in entry).toBe(false);
  });
});

import { recordFormSubforms } from '../utils/recordFormNavigation';
import { deriveRelatedLists } from '../utils/deriveRelatedLists';
import { buildDefaultPageColumns, buildDefaultPageSchema, recordPagePinsDetails } from '@object-ui/plugin-detail';

describe('a child entered on the parent form vs the record page layout (objectstack#41075)', () => {
  // The measurement objectstack#41075 asked for, through the pipeline the
  // console runs: `attachInlineSubforms` → `recordFormSubforms` is what the New
  // and Edit forms are handed as `subforms`; `deriveRelatedLists` → the
  // `related` the record page hands `buildDefaultPageSchema` (isBody from
  // `isPrimary`, `keepsTab` as given) → `recordPagePinsDetails` on a 1184 px
  // full page (a 1440 px window, sidebar expanded). ADR-0035's 2026-11-20 note
  // (ruling B on objectstack#35889) ties the two sides to one declaration: a
  // parent field group naming the child both inlines it in the form and makes
  // it a body table in the overview, and `inlineEdit` alone inlines nothing.
  const child = (fk: Record<string, unknown>) => ({
    name: 'customer_demand',
    label: 'Product demand',
    fields: {
      product: { type: 'text', label: 'Product' },
      quantity: { type: 'number', label: 'Quantity' },
      customer: { type: 'master_detail', reference: 'customer', inlineEdit: 'grid', ...fk },
    },
  });
  const customer = (fieldGroups: unknown[]) => ({
    name: 'customer',
    label: 'Customer',
    fields: { name: { type: 'text', label: 'Name', group: 'basic' } },
    fieldGroups: [{ key: 'basic', label: 'Basic' }, ...fieldGroups],
  });
  const measure = (objects: any[]) => {
    const composed = attachInlineSubforms(objects);
    const parent = composed.find((o) => o.name === 'customer')!;
    const formSubforms = recordFormSubforms(parent);
    const related = deriveRelatedLists(parent, composed).map((rel) => ({
      objectName: rel.childObject,
      relationshipField: rel.referenceField,
      title: rel.childLabel,
      ...(rel.isPrimary ? { isPrimary: true, isBody: true } : {}),
      ...(rel.keepsTab ? { keepsTab: true } : {}),
    }));
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(parent as any, { related }))!;
    const tabs = (buildDefaultPageSchema(parent as any, { related }) as any).regions[0].components
      .find((n: any) => n.type === 'page:tabs').properties.items.map((i: any) => i.value);
    return { formSubforms, pins: recordPagePinsDetails(1184, columns, true), tabs };
  };

  it("the triage recipe (inlineEdit: 'grid', no group): the page pins with the child a tab, but the form inlines no grid", () => {
    const { formSubforms, pins, tabs } = measure([customer([]), child({})]);
    expect(pins).toBe(true);
    expect(tabs).toContain('related:customer_demand.customer');
    expect(formSubforms).toBeUndefined();
  });

  it('a parent group placing the child: the form inlines the grid, but the page keeps one column', () => {
    const { formSubforms, pins, tabs } = measure([
      customer([{ key: 'demand', label: 'Product demand', relatedList: 'customer_demand' }]),
      child({}),
    ]);
    expect(formSubforms?.map((s: any) => s.childObject)).toEqual(['customer_demand']);
    expect(pins).toBe(false);
    // The tab stays (relatedLists undeclared); the table is ALSO in the overview.
    expect(tabs).toContain('related:customer_demand.customer');
  });
});

describe('deriveRelatedLists — the placing group\'s tableColumns ride the body table (objectstack#41414)', () => {
  const line = { name: 'quote_line', fields: { product: { type: 'text' }, amount: { type: 'currency' }, quote: { type: 'master_detail', reference: 'quote' } } };
  const quote = (group: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    name: 'quote',
    fields: {},
    fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'quote_line', ...group }],
    ...extra,
  });

  it('a group-placed list carries the group\'s tableColumns beside its columns', () => {
    const [list] = deriveRelatedLists(
      quote({ tableColumns: ['product', 'amount'] }, { relatedLists: [{ list: 'quote_line', columns: ['product'] }] }) as never,
      [line] as never[],
    );
    expect(list).toMatchObject({ childObject: 'quote_line', isPrimary: true, columns: ['product'], tableColumns: ['product', 'amount'] });
  });

  it('a relatedLists entry\'s columns stay the tab\'s; tableColumns stay the table\'s', () => {
    const [list] = deriveRelatedLists(
      quote({ tableColumns: ['product', 'amount'] }, { relatedLists: [{ list: 'quote_line', columns: ['amount'] }] }) as never,
      [line] as never[],
    );
    expect(list).toMatchObject({ columns: ['amount'], tableColumns: ['product', 'amount'] });
  });

  it('a group declaring none adds no key', () => {
    const [list] = deriveRelatedLists(quote({}) as never, [line] as never[]);
    expect('tableColumns' in list).toBe(false);
  });
});
