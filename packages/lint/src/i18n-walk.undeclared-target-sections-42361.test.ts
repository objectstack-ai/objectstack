// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42361] A field group an extension places on an object the stack does not
// define is the stack's own text, as the fields it adds there are (#42420):
// no other package can translate it. The walk emits its `_sections` heading
// and nothing else about the target's groups.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries } from './i18n-walk.js';
import { validateTranslationReferences } from './validate-translation-references.js';

/** A module adding a field and a group that holds it to a platform object. */
const TAX_EXTENSION = {
  extend: 'sys_organization',
  fields: { tax_region: { label: 'Tax Region', type: 'text', group: 'tax' } },
  place: [{ group: { key: 'tax', label: 'Tax' } }],
};

const sections = (config: any) =>
  collectExpectedEntries(config, { warnedGroups: new Set() })
    .filter((e) => e.source === 'section')
    .map((e) => [e.path.join('.'), e.sourceValue, e.inline]);

const TAX_HEADING = ['objects.sys_organization._sections.tax.label', 'Tax', 'Tax'];

describe('collectExpectedEntries: a group placed on an object the stack does not define (#42361)', () => {
  it('emits the heading of a placed group that holds an added field, for each way to put the field in it', () => {
    const listed = {
      extend: 'sys_organization',
      fields: { tax_region: { label: 'Tax Region', type: 'text' } },
      place: [{ group: { key: 'tax', label: 'Tax', fields: ['tax_region'] } }],
    };
    const placedField = {
      extend: 'sys_organization',
      fields: { tax_region: { label: 'Tax Region', type: 'text' } },
      place: [{ group: { key: 'tax', label: 'Tax' } }, { field: 'tax_region', group: 'tax' }],
    };
    for (const ext of [TAX_EXTENSION, listed, placedField]) {
      expect(sections({ objects: [], objectExtensions: [ext] })).toEqual([TAX_HEADING]);
    }
  });

  it('emits it when a packages[] entry carries the extension', () => {
    const stack = { packages: [{ manifest: { id: 'com.acme.tax', objectExtensions: [TAX_EXTENSION] } }] };
    expect(sections(stack)).toEqual([TAX_HEADING]);
  });

  it('emits a key `os validate` accepts', () => {
    const stack = {
      objects: [],
      objectExtensions: [TAX_EXTENSION],
      translations: [{ 'zh-CN': { objects: { sys_organization: { _sections: { tax: { label: '税务' } } } } } }],
    };
    expect(validateTranslationReferences(stack)).toEqual([]);
  });

  it('emits nothing for a placed group that holds no added field: it draws no heading', () => {
    const ext = {
      extend: 'sys_organization',
      fields: { tax_region: { label: 'Tax Region', type: 'text' } },
      place: [{ group: { key: 'tax', label: 'Tax' } }],
    };
    expect(sections({ objects: [], objectExtensions: [ext] })).toEqual([]);
  });

  it('emits nothing for a group of the target the extension only names: its owner translates it', () => {
    const ext = {
      extend: 'sys_organization',
      fields: { tax_region: { label: 'Tax Region', type: 'text', group: 'overview' } },
    };
    expect(sections({ objects: [], objectExtensions: [ext] })).toEqual([]);
  });

  it('leaves out the groups a `.custom` arrangement restates, and keeps the placed one it arranges', () => {
    const custom = {
      extend: 'sys_organization',
      priority: 300,
      fields: { note: { label: 'Note', type: 'text', group: 'overview' } },
      fieldGroups: [{ key: 'overview', label: 'Overview' }, { key: 'tax', label: 'Tax' }],
    };
    const stack = {
      packages: [
        { manifest: { id: 'com.acme.tax', objectExtensions: [TAX_EXTENSION] } },
        { manifest: { id: 'com.acme.tax.custom', objectExtensions: [custom] } },
      ],
    };
    expect(sections(stack)).toEqual([TAX_HEADING]);
  });

  // The known limit: the stack does not carry the target, so the walk cannot
  // see that `sys_user` declares no `fieldGroups` and that the registry
  // therefore does not add the group (it says so in the boot log).
  it('emits the heading for a target that declares no groups too', () => {
    expect(sections({ objects: [], objectExtensions: [{ ...TAX_EXTENSION, extend: 'sys_user' }] })).toEqual([
      ['objects.sys_user._sections.tax.label', 'Tax', 'Tax'],
    ]);
  });
});
