// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42283] A field group one package places on another package's object
// (`objectExtensions[].place[].group`) renders as a section of the target's
// record page, headed by `objects.<target>._sections.<key>.label` — the key
// `os validate` accepts since #40925. The shared walker behind `os i18n
// extract` and `os i18n check` read only the object's own `fieldGroups`, so
// the key was never proposed and never reported missing. It now derives the
// sections from the served projection (`servedFieldGroupsByObject`), for
// top-level and `packages[]` carriers alike, only where the registry applies
// the placement.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries } from './i18n-walk.js';
import { validateTranslationReferences } from './validate-translation-references.js';

const ACCOUNT = {
  name: 'account',
  label: 'Account',
  fields: {
    name: { label: 'Name', group: 'basics' },
    industry: { label: 'Industry' },
  },
  fieldGroups: [{ key: 'basics', label: 'Basic Information' }],
};

/** An extension adding a field and a group that lists it. */
const TAX_EXTENSION = {
  extend: 'account',
  fields: { tax_region: { label: 'Tax Region', type: 'text' } },
  place: [{ group: { key: 'tax', label: 'Tax', fields: ['tax_region'] }, after: 'basics' }],
};

const sections = (config: any) =>
  collectExpectedEntries(config, { warnedGroups: new Set() })
    .filter((e) => e.source === 'section')
    .map((e) => [e.path.join('.'), e.sourceValue, e.inline]);

describe('collectExpectedEntries — a field group an extension places (#42283)', () => {
  it('emits the placed group\'s _sections key beside the owner\'s, top-level carrier', () => {
    expect(sections({ objects: [ACCOUNT], objectExtensions: [TAX_EXTENSION] })).toEqual([
      ['objects.account._sections.basics.label', 'Basic Information', 'Basic Information'],
      ['objects.account._sections.tax.label', 'Tax', 'Tax'],
    ]);
  });

  it('emits it when another packages[] entry carries the extension', () => {
    const stack = {
      objects: [ACCOUNT],
      packages: [
        { manifest: { id: 'com.acme.crm', objects: [ACCOUNT] } },
        { manifest: { id: 'com.acme.tax', objectExtensions: [TAX_EXTENSION] } },
      ],
    };
    expect(sections(stack)).toContainEqual(['objects.account._sections.tax.label', 'Tax', 'Tax']);
  });

  it('reads a field placement into a placed group that lists no fields', () => {
    const ext = {
      extend: 'account',
      fields: { tax_id: { label: 'Tax ID', type: 'text' } },
      place: [{ group: { key: 'tax', label: 'Tax' } }, { field: 'tax_id', group: 'tax' }],
    };
    expect(sections({ objects: [ACCOUNT], objectExtensions: [ext] }))
      .toContainEqual(['objects.account._sections.tax.label', 'Tax', 'Tax']);
  });

  it('does not move a field the extension does not own (an earlier extension declares it)', () => {
    const first = {
      extend: 'account',
      priority: 100,
      fields: { tax_id: { label: 'Tax ID', type: 'text', group: 'basics' } },
    };
    const second = {
      extend: 'account',
      priority: 200,
      fields: { tax_id: { label: 'Tax ID', type: 'text', group: 'basics' } },
      place: [{ group: { key: 'tax', label: 'Tax' } }, { field: 'tax_id', group: 'tax' }],
    };
    const stack = {
      objects: [ACCOUNT],
      packages: [
        { manifest: { id: 'com.acme.crm', objects: [ACCOUNT] } },
        { manifest: { id: 'com.acme.first', objectExtensions: [first] } },
        { manifest: { id: 'com.acme.second', objectExtensions: [second] } },
      ],
    };
    expect(sections(stack)).toEqual([
      ['objects.account._sections.basics.label', 'Basic Information', 'Basic Information'],
    ]);
  });

  it('keeps only owned names in a placed group\'s own fields list (an earlier extension declares the field)', () => {
    const first = {
      extend: 'account',
      priority: 100,
      fields: { tax_id: { label: 'Tax ID', type: 'text', group: 'ids' } },
      place: [{ group: { key: 'ids', label: 'Identifiers' } }],
    };
    const second = {
      extend: 'account',
      priority: 200,
      fields: { tax_id: { label: 'Tax ID', type: 'text', group: 'ids' } },
      place: [{ group: { key: 'tax', label: 'Tax', fields: ['tax_id'] } }],
    };
    const stack = {
      objects: [ACCOUNT],
      packages: [
        { manifest: { id: 'com.acme.crm', objects: [ACCOUNT] } },
        { manifest: { id: 'com.acme.first', objectExtensions: [first] } },
        { manifest: { id: 'com.acme.second', objectExtensions: [second] } },
      ],
    };
    expect(sections(stack)).toEqual([
      ['objects.account._sections.basics.label', 'Basic Information', 'Basic Information'],
      ['objects.account._sections.ids.label', 'Identifiers', 'Identifiers'],
    ]);
  });

  it('under a .custom arrangement, a field placed into a group the arrangement drops shows ungrouped', () => {
    const placing = {
      extend: 'account',
      fields: { tax_id: { label: 'Tax ID', type: 'text', group: 'basics' } },
      place: [{ group: { key: 'tax', label: 'Tax' } }, { field: 'tax_id', group: 'tax' }],
    };
    const custom = { extend: 'account', priority: 300, fieldGroups: [{ key: 'basics', label: 'Basic Information' }] };
    const owner = { ...ACCOUNT, fields: { industry: { label: 'Industry' } } };
    const stack = {
      objects: [owner],
      packages: [
        { manifest: { id: 'com.acme.crm', objects: [owner] } },
        { manifest: { id: 'com.acme.tax', objectExtensions: [placing] } },
        { manifest: { id: 'com.acme.crm.custom', objectExtensions: [custom] } },
      ],
    };
    expect(sections(stack)).toEqual([]);
  });

  it('under a .custom arrangement, a placement into a key only the arrangement carries is not applied', () => {
    const placing = {
      extend: 'account',
      fields: { tax_id: { label: 'Tax ID', type: 'text' } },
      place: [{ field: 'tax_id', group: 'main' }],
    };
    const custom = { extend: 'account', priority: 300, fieldGroups: [{ key: 'main', label: 'Main' }] };
    const owner = { ...ACCOUNT, fields: { industry: { label: 'Industry' } } };
    const stack = {
      objects: [owner],
      packages: [
        { manifest: { id: 'com.acme.crm', objects: [owner] } },
        { manifest: { id: 'com.acme.tax', objectExtensions: [placing] } },
        { manifest: { id: 'com.acme.crm.custom', objectExtensions: [custom] } },
      ],
    };
    expect(sections(stack)).toEqual([]);
  });

  it('leaves a field where it is when the placement names a group the object is not served with', () => {
    const ext = {
      extend: 'account',
      fields: { tax_id: { label: 'Tax ID', type: 'text', group: 'basics' } },
      place: [{ field: 'tax_id', group: 'nowhere' }],
    };
    const bare = { ...ACCOUNT, fields: { industry: { label: 'Industry' } } };
    expect(sections({ objects: [bare], objectExtensions: [ext] })).toEqual([
      ['objects.account._sections.basics.label', 'Basic Information', 'Basic Information'],
    ]);
  });

  it('does not file a field into a placed group that places a related list', () => {
    const ext = {
      extend: 'account',
      fields: { tax_id: { label: 'Tax ID', type: 'text' } },
      place: [{ group: { key: 'contracts', label: 'Contracts', relatedList: 'contract' } }, { field: 'tax_id', group: 'contracts' }],
    };
    // The child hides its list, so the group draws no table heading (#43379):
    // a `contracts` heading here could only come from the field.
    const contract = { name: 'contract', fields: { account: { type: 'lookup', reference: 'account', relatedList: false } } };
    expect(sections({ objects: [ACCOUNT, contract], objectExtensions: [ext] })).toEqual([
      ['objects.account._sections.basics.label', 'Basic Information', 'Basic Information'],
    ]);
  });

  it('expects an owner group whose only visible members are fields an extension adds', () => {
    const owner = { ...ACCOUNT, fields: { name: { label: 'Name' } } };
    const ext = { extend: 'account', fields: { tax_id: { label: 'Tax ID', type: 'text', group: 'basics' } } };
    expect(sections({ objects: [owner] })).toEqual([]);
    expect(sections({ objects: [owner], objectExtensions: [ext] })).toEqual([
      ['objects.account._sections.basics.label', 'Basic Information', 'Basic Information'],
    ]);
  });

  it('reads a .custom arrangement: its groups are expected, the owner groups it drops are not', () => {
    const custom = {
      extend: 'account',
      fields: { tax_id: { label: 'Tax ID', type: 'text', group: 'main' } },
      fieldGroups: [{ key: 'main', label: 'Main' }],
    };
    expect(sections({ objects: [ACCOUNT], objectExtensions: [custom] })).toEqual([
      ['objects.account._sections.main.label', 'Main', 'Main'],
    ]);
  });

  it('emits nothing for a placement the registry does not apply (target declares no fieldGroups)', () => {
    const bare = { name: 'account', label: 'Account', fields: { name: { label: 'Name' } } };
    expect(sections({ objects: [bare], objectExtensions: [TAX_EXTENSION] })).toEqual([]);
  });

  it('keeps the owner\'s group when a placement reuses its key', () => {
    const ext = {
      ...TAX_EXTENSION,
      place: [{ group: { key: 'basics', label: 'Overridden', fields: ['tax_region'] } }],
    };
    expect(sections({ objects: [ACCOUNT], objectExtensions: [ext] })).toEqual([
      ['objects.account._sections.basics.label', 'Basic Information', 'Basic Information'],
    ]);
  });

  it('control: an object nothing extends emits exactly its own groups', () => {
    expect(sections({ objects: [ACCOUNT] })).toEqual([
      ['objects.account._sections.basics.label', 'Basic Information', 'Basic Information'],
    ]);
  });

  it('every key it emits is one os validate accepts', () => {
    const config = {
      objects: [ACCOUNT],
      objectExtensions: [TAX_EXTENSION],
      translations: [{ 'zh-CN': { objects: { account: { _sections: { basics: { label: '基本信息' }, tax: { label: '税务' } } } } } }],
    };
    expect(sections(config).map((row) => row[0])).toContain('objects.account._sections.tax.label');
    const issues = validateTranslationReferences(config as any);
    expect(issues.filter((issue: any) => JSON.stringify(issue).includes('_sections'))).toEqual([]);
  });
});
