// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
// The source under test loads this on first use; loaded here, no case's time limit pays for it.
import '@objectstack/spec/kernel';
import { loadHanRomanizer } from '../../metadata-admin/romanizeHan';
import { anonymousFormIntakeSlug, FormSchema } from '@objectstack/spec/ui';
import {
  addressHolderShownName,
  addressProblem,
  fieldsNotServedOn,
  fieldsOnForm,
  fillableFields,
  isPublicFormItem,
  missingRequiredFields,
  newPublicFormModel,
  objectRequiredFields,
  offerableFields,
  previewSectionsOf,
  requiredOnForm,
  publicFormItemOf,
  publicFormModelOf,
  slugFromTitle,
  withAddress,
  takenAddresses,
  withField,
  withFieldMoved,
  withoutField,
  withoutSection,
  withRequired,
  withSection,
  withSectionLabel,
  withSectionMoved,
} from './publicFormDesign';

/**
 * objectstack#36444, objectstack#37087 — the rules of Studio's `form` editor:
 * which fields a form may hold and must keep, the address rule, and the `form`
 * item a design is saved as (ADR-0159: its body at the top level).
 */

const lead = {
  name: 'crm_lead',
  fields: {
    name: { type: 'text', label: 'Lead Name', required: true },
    company: { type: 'text', label: 'Company' },
    email: { type: 'email', label: 'Email', required: true },
    phone: { type: 'phone', label: 'Phone' },
    title: { type: 'text', label: 'Title' },
    score: { type: 'formula', label: 'Score' },
    total: { type: 'summary', label: 'Total' },
    code: { type: 'autonumber', label: 'Code' },
    internal: { type: 'text', label: 'Internal', hidden: true },
    locked: { type: 'text', label: 'Locked', readonly: true },
    owning_business_unit_id: { type: 'lookup', system: true, hidden: true },
    created_at: { type: 'datetime', label: 'Created' },
  },
};

const stored = {
  name: 'crm_lead.web_to_lead',
  object: 'crm_lead',
  label: 'Contact us',
  _packageId: 'com.example.crm',
  type: 'simple',
  sections: [
      {
        name: 'contact_us',
        label: 'Contact us',
        collapsible: false,
        columns: 1,
        fields: [
          { field: 'name', required: true, span: 'auto' },
          { field: 'company' },
          { field: 'email', required: true },
          { field: 'phone' },
          { field: 'title' },
        ],
      },
    ],
  sharing: { enabled: true, publicLink: '/forms/contact-us', allowAnonymous: true },
};

const required = new Set(objectRequiredFields(lead));

describe('the fields a public form may hold', () => {
  it('offers the fillable fields only: no hidden, read-only, system, formula, roll-up or auto-number field', () => {
    expect(fillableFields(lead).map((f) => f.name)).toEqual(['name', 'company', 'email', 'phone', 'title']);
  });
  it('knows the fields the object requires', () => {
    expect(objectRequiredFields(lead)).toEqual(['name', 'email']);
  });
  it('does not hold a form to a field the object fills in itself (a default value, or a default choice)', () => {
    const withDefaults = {
      fields: {
        status: { type: 'select', required: true, defaultValue: 'new' },
        stage: { type: 'select', required: true, options: [{ value: 'a' }, { value: 'b', default: true }] },
        source: { type: 'select', required: true, options: [{ value: 'web' }] },
      },
    };
    expect(objectRequiredFields(withDefaults)).toEqual(['source']);
  });
  it('reads `fields` as an array too', () => {
    expect(fillableFields({ fields: [{ name: 'a', type: 'text' }, { name: 'b', type: 'formula' }] }).map((f) => f.name)).toEqual(['a']);
  });
});

describe('the model of a stored public form', () => {
  it('reads title, address, sections and required marks', () => {
    const model = publicFormModelOf(stored);
    expect(model).toMatchObject({ name: 'crm_lead.web_to_lead', object: 'crm_lead', title: 'Contact us', slug: 'contact-us', enabled: true });
    expect(model.sections).toEqual([
      {
        key: 'contact_us',
        label: 'Contact us',
        fields: [
          { field: 'name', required: true },
          { field: 'company', required: false },
          { field: 'email', required: true },
          { field: 'phone', required: false },
          { field: 'title', required: false },
        ],
      },
    ]);
  });

  it('writes back only what was edited, keeping every other key and dropping the read\'s decorations', () => {
    let model = publicFormModelOf(stored);
    model = withRequired(model, 'phone', true, required);
    model = withoutField(model, 'title', required);
    model = { ...model, title: 'Get in touch' };
    const item = publicFormItemOf(model, stored);
    expect(item._packageId).toBeUndefined();
    expect(item.label).toBe('Get in touch');
    expect(item.title).toBe('Get in touch');
    expect(item.sections[0]).toEqual({
      name: 'contact_us',
      label: 'Contact us',
      collapsible: false,
      columns: 1,
      fields: [
        { field: 'name', required: true, span: 'auto' },
        { field: 'company' },
        { field: 'email', required: true },
        { field: 'phone', required: true },
      ],
    });
    expect(item.sharing).toEqual(stored.sharing);
    // The served rule still opens it, at the same address.
    expect(anonymousFormIntakeSlug(item.sharing)).toBe('contact-us');
  });

  it('writes the after-submit message as a thank-you panel, and removes it when cleared', () => {
    const model = { ...publicFormModelOf(stored), thankYouTitle: 'Thanks!', thankYouMessage: 'We will be in touch.' };
    const item = publicFormItemOf(model, stored);
    expect(item.submitBehavior).toEqual({ kind: 'thank-you', title: 'Thanks!', message: 'We will be in touch.' });
    const back = publicFormModelOf(item);
    expect([back.thankYouTitle, back.thankYouMessage]).toEqual(['Thanks!', 'We will be in touch.']);
    const cleared = publicFormItemOf({ ...back, thankYouTitle: '', thankYouMessage: '' }, item);
    expect(cleared.submitBehavior).toBeUndefined();
  });

  it('keeps a submit behaviour that is not a thank-you panel', () => {
    const redirecting = { ...stored, submitBehavior: { kind: 'redirect', url: '/thanks' } };
    const item = publicFormItemOf(publicFormModelOf(redirecting), redirecting);
    expect(item.submitBehavior).toEqual({ kind: 'redirect', url: '/thanks' });
  });
});

describe('writing back a form stored in other shapes the spec allows', () => {
  it('keeps every key of a section stored without a name, and of its field entries', () => {
    const unnamed = {
      ...stored,
      sections: [
          {
            label: 'About you',
            description: 'Tell us who you are',
            columns: 2,
            collapsible: true,
            collapsed: false,
            visibleOn: "record.source == 'web'",
            fields: [{ field: 'name', required: true, span: 'full' }, { field: 'company', helpText: 'Where you work' }, 'email'],
          },
          { name: 'more', columns: 1, fields: [{ field: 'phone', placeholder: '+1' }] },
        ],
    };
    let model = publicFormModelOf(unnamed);
    expect(model.sections.map((s) => s.key)).toEqual(['section_1', 'more']);
    model = withRequired(model, 'company', true, required);
    model = withFieldMoved(model, 'phone', 'section_1', 0);
    const item = publicFormItemOf(model, unnamed);
    expect(item.sections[0]).toEqual({
      name: 'section_1',
      label: 'About you',
      description: 'Tell us who you are',
      columns: 2,
      collapsible: true,
      collapsed: false,
      visibleOn: "record.source == 'web'",
      fields: [
        // A field moved from another section keeps its own keys.
        { field: 'phone', placeholder: '+1' },
        { field: 'name', required: true, span: 'full' },
        { field: 'company', helpText: 'Where you work', required: true },
        // A field stored as its bare name is written as an entry.
        { field: 'email' },
      ],
    });
    expect(item.sections[1]).toEqual({ name: 'more', columns: 1, fields: [] });
  });

  it('keys an unnamed section apart from a section named like its place', () => {
    const clash = { ...stored, sections: [{ label: 'A', columns: 2, fields: ['name'] }, { name: 'section_1', label: 'B', fields: ['email'] }] };
    const model = publicFormModelOf(clash);
    expect(model.sections.map((s) => s.key)).toEqual(['section_2', 'section_1']);
    const item = publicFormItemOf(model, clash);
    expect(item.sections.map((s: { label: string; columns?: number }) => [s.label, s.columns])).toEqual([['A', 2], ['B', undefined]]);
  });

  it('keeps titles and labels stored as maps of translations when they were not edited', () => {
    const translated = {
      ...stored,
      label: undefined,
      title: { en: 'Contact us', 'zh-CN': '联系我们' },
      description: { en: 'We reply in a day', 'zh-CN': '一天内回复' },
      sections: [{ ...stored.sections[0], label: { en: 'About you', 'zh-CN': '关于你' } }],
      submitBehavior: { kind: 'thank-you', title: { en: 'Thanks', 'zh-CN': '谢谢' }, message: 'We will be in touch.' },
    };
    const model = withRequired(publicFormModelOf(translated), 'phone', true, required);
    const item = publicFormItemOf({ ...model, thankYouMessage: 'Talk soon.' }, translated);
    expect(item.title).toEqual(translated.title);
    expect(item.description).toEqual(translated.description);
    expect(item.sections[0].label).toEqual({ en: 'About you', 'zh-CN': '关于你' });
    expect(item.submitBehavior).toEqual({ kind: 'thank-you', title: { en: 'Thanks', 'zh-CN': '谢谢' }, message: 'Talk soon.' });
    expect(item.label).toBeUndefined();

    // A text the person did edit replaces the map.
    const renamed = withSectionLabel({ ...model, title: 'Get in touch' }, 'contact_us', 'Who you are');
    const edited = publicFormItemOf(renamed, translated);
    expect(edited.title).toBe('Get in touch');
    expect(edited.label).toBe('Get in touch');
    expect(edited.sections[0].label).toBe('Who you are');
  });

  it('keeps a thank-you title stored as translations when only the message is cleared', () => {
    const translated = { ...stored, submitBehavior: { kind: 'thank-you', title: { en: 'Thanks', 'zh-CN': '谢谢' }, message: 'We will be in touch.' } };
    const item = publicFormItemOf({ ...publicFormModelOf(translated), thankYouMessage: '' }, translated);
    expect(item.submitBehavior).toEqual({ kind: 'thank-you', title: { en: 'Thanks', 'zh-CN': '谢谢' } });
  });

  it('writes no column count onto a section that had none', () => {
    const model = withSection(newPublicFormModel('crm_lead', 'Demo signup', 'demo-signup', lead), 'More');
    const item = publicFormItemOf(model, null);
    expect(item.sections.map((s: Record<string, unknown>) => 'columns' in s)).toEqual([false, false]);
    const kept = publicFormItemOf(publicFormModelOf(stored), stored);
    expect(kept.sections[0].columns).toBe(1);
  });
});

describe('a `form` item read and written back (objectstack#37087)', () => {
  /** An old-shape form as the `form` reads serve it: projected from a `view` container, with its `data` binding. */
  const projected = {
    ...stored,
    data: { provider: 'object', object: 'crm_lead' },
    _formDefinedIn: 'view',
  };

  it('writes an old-shape form back as a `form` item: no `data`, no read decorations', () => {
    const item = publicFormItemOf({ ...publicFormModelOf(projected), title: 'Get in touch' }, projected);
    expect(item.data).toBeUndefined();
    expect(item._formDefinedIn).toBeUndefined();
    expect(item.title).toBe('Get in touch');
    expect(FormSchema.safeParse(item).success).toBe(true);
  });

  it('writes the switch and the sign-in rule back as read: a form switched off stays off', () => {
    const off = { ...stored, sharing: { enabled: false, publicLink: 'contact-us', allowAnonymous: true } };
    const model = publicFormModelOf(off);
    expect([model.public, model.enabled, model.allowAnonymous]).toEqual([true, false, true]);
    const item = publicFormItemOf({ ...model, title: 'Get in touch' }, off);
    // The address the designer did not change is kept as stored.
    expect(item.sharing).toEqual({ enabled: false, publicLink: 'contact-us', allowAnonymous: true });
    expect(anonymousFormIntakeSlug(item.sharing)).toBeNull();
    // A changed address is written in the address form.
    expect(publicFormItemOf({ ...model, slug: 'talk-to-us' }, off).sharing.publicLink).toBe('/forms/talk-to-us');
  });

  it('edits a form with no public address (one an action opens) without giving it one', () => {
    const internal = { name: 'crm_lead.quick_add', object: 'crm_lead', sections: [{ name: 'main', fields: ['name', 'email'] }] };
    expect(isPublicFormItem(internal)).toBe(false);
    const model = publicFormModelOf(internal);
    expect([model.public, model.slug]).toEqual([false, '']);
    const item = publicFormItemOf(withField(model, 'phone', 'main', required), internal);
    expect(item.sharing).toBeUndefined();
    expect(item.sections[0].fields.map((f: { field: string }) => f.field)).toEqual(['name', 'email', 'phone']);
  });

  it('counts as a public form any `form` item whose sharing opens once switched on', () => {
    expect(isPublicFormItem(stored)).toBe(true);
    expect(isPublicFormItem({ ...stored, sharing: { ...stored.sharing, enabled: false } })).toBe(true);
    expect(isPublicFormItem({ ...stored, sharing: { ...stored.sharing, allowAnonymous: false } })).toBe(false);
  });
});

describe('a new public form', () => {
  it('starts on with one section holding the fields the object requires, and saves as a `form` item of its object', () => {
    const model = newPublicFormModel('crm_lead', 'Demo signup', 'demo-signup', lead);
    expect(model.name).toBe('crm_lead.demo_signup');
    expect(model.sections).toEqual([{ key: 'main', label: '', fields: [{ field: 'name', required: true }, { field: 'email', required: true }] }]);
    const item = publicFormItemOf(withField(withField(model, 'company', null, required), 'phone', null, required), null);
    expect(item).toMatchObject({ name: 'crm_lead.demo_signup', object: 'crm_lead', label: 'Demo signup', title: 'Demo signup' });
    expect(item.sharing).toEqual({ enabled: true, allowAnonymous: true, publicLink: '/forms/demo-signup' });
    expect(item.sections[0].fields.map((f: { field: string }) => f.field)).toEqual(['name', 'email', 'company', 'phone']);
    expect(isPublicFormItem(item)).toBe(true);
    expect(anonymousFormIntakeSlug(item.sharing)).toBe('demo-signup');
    // The body the `form` door accepts: no `viewKind`, `config` or `data`.
    expect(FormSchema.safeParse(item).success).toBe(true);
  });

  it('makes an address from a title', () => {
    expect(slugFromTitle('Demo signup')).toBe('demo-signup');
    expect(slugFromTitle('  Contact Us — 2026!  ')).toBe('contact-us-2026');
  });

  // Read from a fresh instance: the `unit` project runs with `isolate: false`, so an
  // earlier file in the same worker may have loaded the dictionary into the shared one.
  it('makes no address from a Chinese title before the pinyin dictionary has loaded', async () => {
    vi.resetModules();
    const fresh = await import('./publicFormDesign');
    expect(fresh.slugFromTitle('线索')).toBe('');
  });
});

describe('the address', () => {
  const taken = takenAddresses([stored, { name: 'x.form', object: 'x' }, { name: 'x.other', sharing: { publicLink: 'demo' } }]);
  it('is refused empty, malformed, or used by another form (switched off included)', () => {
    expect(addressProblem('', 'crm_lead.new', taken)).toBe('empty');
    expect(addressProblem('Contact Us', 'crm_lead.new', taken)).toBe('shape');
    expect(addressProblem('a', 'crm_lead.new', taken)).toBe('shape');
    expect(addressProblem('-x', 'crm_lead.new', taken)).toBe('shape');
    expect(addressProblem('contact-us', 'crm_lead.new', taken)).toBe('taken');
    expect(addressProblem('demo', 'crm_lead.new', taken)).toBe('taken');
    // The holder comes with the name it is shown by, not only its item name.
    expect(taken.get('demo')).toEqual({ name: 'x.other', title: 'other', packageId: null });
  });
  it('names a holder sharing the title by its package name, and by the id only when no name is read', () => {
    const holder = { title: 'Contact us', packageId: 'com.example.support' };
    const asking = { title: 'Contact us', packageId: 'com.example.crm' };
    const names = new Map([['com.example.support', { name: 'Support desk' }]]);
    expect(addressHolderShownName(holder, asking, names)).toBe('Contact us (Support desk)');
    expect(addressHolderShownName(holder, asking, null)).toBe('Contact us (com.example.support)');
    expect(addressHolderShownName({ ...holder, title: 'Help' }, asking, names)).toBe('Help');
    expect(addressHolderShownName(holder, { ...asking, packageId: 'com.example.support' }, names)).toBe('Contact us');
  });
  it('is the form\'s own address, or a free one', () => {
    expect(addressProblem('contact-us', 'crm_lead.web_to_lead', taken)).toBeNull();
    expect(addressProblem('demo-signup', 'crm_lead.new', taken)).toBeNull();
  });
});

describe('editing the fields', () => {
  const model = publicFormModelOf(stored);

  it('refuses to remove a field the object requires, and removes any other', () => {
    expect(withoutField(model, 'email', required)).toBe(model);
    expect(fieldsOnForm(withoutField(model, 'title', required))).not.toContain('title');
  });

  it('keeps a field the object requires required on the form', () => {
    const after = withRequired(model, 'email', false, required);
    expect(after.sections[0].fields.find((f) => f.field === 'email')?.required).toBe(true);
    expect(withRequired(model, 'phone', true, required).sections[0].fields.find((f) => f.field === 'phone')?.required).toBe(true);
  });

  it('adds a field once, required when the object requires it', () => {
    const without = withoutField(model, 'title', required);
    expect(withField(without, 'title', 'contact_us', required).sections[0].fields.at(-1)).toEqual({ field: 'title', required: false });
    expect(withField(model, 'title', 'contact_us', required)).toBe(model);
  });

  it('moves a field within a section and across sections', () => {
    const reordered = withFieldMoved(model, 'title', 'contact_us', 0);
    expect(fieldsOnForm(reordered)).toEqual(['title', 'name', 'company', 'email', 'phone']);
    const two = withSection(model, 'About you');
    const key = two.sections[1].key;
    const moved = withFieldMoved(two, 'phone', key, 0);
    expect(moved.sections[1].fields).toEqual([{ field: 'phone', required: false }]);
    expect(fieldsOnForm(moved)).toHaveLength(5);
  });

  it('groups fields into named sections; removing a section keeps its fields', () => {
    const two = withSection(model, 'About you');
    const key = two.sections[1].key;
    const moved = withFieldMoved(two, 'phone', key, 0);
    const swapped = withSectionMoved(moved, key, -1);
    expect(swapped.sections.map((s) => s.label)).toEqual(['About you', 'Contact us']);
    const gone = withoutSection(swapped, key);
    expect(gone.sections).toHaveLength(1);
    expect(fieldsOnForm(gone).sort()).toEqual(['company', 'email', 'name', 'phone', 'title']);
    expect(withoutSection(gone, gone.sections[0].key)).toBe(gone);
  });

  it('names the object-required fields a form lacks', () => {
    const lacking = { ...model, sections: [{ ...model.sections[0], fields: [{ field: 'company', required: false }] }] };
    expect(missingRequiredFields(lacking, required)).toEqual(['name', 'email']);
    expect(missingRequiredFields(model, required)).toEqual([]);
  });

  it('previews an untitled section with no heading', () => {
    const model = newPublicFormModel('crm_lead', 'Demo signup', 'demo-signup', lead);
    expect(previewSectionsOf(model)).toEqual([{ fields: [{ field: 'name', required: true }, { field: 'email', required: true }] }]);
  });

  it('previews the sections as the runtime form takes them', () => {
    expect(previewSectionsOf(model)[0]).toEqual({
      name: 'contact_us',
      label: 'Contact us',
      fields: [{ field: 'name', required: true }, { field: 'company' }, { field: 'email', required: true }, { field: 'phone' }, { field: 'title' }],
    });
  });
});

/**
 * objectstack#39422 — the editor tells the author what a visitor gets: a field
 * the form's public address never serves (the spec's `isPublicFormServedField`,
 * the rule `GET /forms/:slug` strips by) is not offered, is flagged when already
 * on the form, and is left out of the preview; a Chinese title derives its
 * address through pinyin.
 */
describe('what a visitor gets (objectstack#39422)', () => {
  const repair = {
    name: 'baoxiu_dan',
    fields: {
      name: { type: 'text', label: '标题', required: true },
      guzhang_miaoshu: { type: 'textarea', label: '故障描述' },
      chuli_ren: { type: 'user', label: '处理人' },
      shebei: { type: 'lookup', reference: 'shebei', label: '设备' },
      dingdan: { type: 'master_detail', reference: 'dingdan', label: '订单' },
      queue: { type: 'text', label: '队列' },
    },
  };
  const fields = fillableFields(repair);
  const notServed = new Set(fields.filter((f) => f.notServedPublicly).map((f) => f.name));
  const base = newPublicFormModel('baoxiu_dan', '在线报修', 'baoxiu', repair);

  it('marks the lookup, master-detail, user and server-managed fields as never served publicly', () => {
    expect([...notServed].sort()).toEqual(['chuli_ren', 'dingdan', 'queue', 'shebei']);
  });

  it('does not offer them on a public form, and offers them on a form with no public address', () => {
    expect(offerableFields(base, fields).map((f) => f.name)).toEqual(['guzhang_miaoshu']);
    const inApp = { ...base, public: false, slug: '' };
    expect(offerableFields(inApp, fields).map((f) => f.name)).toEqual(['guzhang_miaoshu', 'chuli_ren', 'shebei', 'dingdan', 'queue']);
  });

  it('flags one already on a public form and leaves it out of the preview', () => {
    const placed = withField(base, 'chuli_ren', null, new Set());
    expect(fieldsNotServedOn(placed, notServed)).toEqual(['chuli_ren']);
    expect(previewSectionsOf(placed, notServed)[0].fields.map((f) => f.field)).toEqual(['name']);
    // A form with no public address is not served at an address: nothing to flag or hide.
    const inApp = { ...placed, public: false, slug: '' };
    expect(fieldsNotServedOn(inApp, notServed)).toEqual([]);
    expect(previewSectionsOf(inApp, notServed)[0].fields.map((f) => f.field)).toEqual(['name', 'chuli_ren']);
  });

  it('never demands an unserved field the object requires on a public form, so the form can still be saved', () => {
    const required = { ...repair, fields: { ...repair.fields, chuli_ren: { type: 'user', label: '处理人', required: true } } };
    const all = fillableFields(required);
    expect([...requiredOnForm(all, true)]).toEqual(['name']);
    // A form an action opens is filled in inside the app, where the user field renders: it is still demanded there.
    expect([...requiredOnForm(all, false)].sort()).toEqual(['chuli_ren', 'name']);
    // A new (public) form does not start with it, and a public form lacking it misses nothing.
    const fresh = newPublicFormModel('baoxiu_dan', '在线报修', 'baoxiu', required);
    expect(fieldsOnForm(fresh)).toEqual(['name']);
    expect(missingRequiredFields(fresh, requiredOnForm(all, true))).toEqual([]);
  });

  it('derives the address of a Chinese title through pinyin once the dictionary has loaded', async () => {
    await loadHanRomanizer();
    expect(slugFromTitle('维修中心')).toBe('weixiu-zhongxin');
    expect(slugFromTitle('Demo 客户等级')).toBe('demo-kehu-dengji');
  });
});

describe('a form that admits visitors and has no address, as the copy of a public form (objectstack#43598)', () => {
  const copied = { name: 'crm_lead.contact', object: 'crm_lead', title: 'Contact us', sections: [], sharing: { enabled: true, allowAnonymous: true } };

  it('is offered an address it need not have, and gets its link when one is typed', () => {
    const model = publicFormModelOf(copied);
    expect(model).toMatchObject({ public: false, slug: '', addressOptional: true });
    // Saved without one, its sharing is as stored.
    expect(publicFormItemOf(model, copied).sharing).toEqual(copied.sharing);

    const addressed = withAddress(model, 'talk-to-us');
    expect(addressed.public).toBe(true);
    expect(publicFormItemOf(addressed, copied).sharing).toEqual({ ...copied.sharing, publicLink: '/forms/talk-to-us' });
    // Typed and taken back again before a save: as it was.
    expect(withAddress(addressed, '')).toEqual(model);
  });

  it('a public form never becomes one by clearing its address, and a form no visitor may fill in is offered none', () => {
    const open = publicFormModelOf({ ...copied, sharing: { ...copied.sharing, publicLink: '/forms/contact' } });
    expect(open.addressOptional).toBe(false);
    const cleared = withAddress(open, '');
    expect(cleared.public).toBe(true);
    expect(addressProblem(cleared.slug, cleared.name, new Map())).toBe('empty');

    for (const sharing of [undefined, { enabled: true, allowAnonymous: false }]) {
      expect(publicFormModelOf({ ...copied, sharing })).toMatchObject({ public: false, addressOptional: false });
    }
  });
});
