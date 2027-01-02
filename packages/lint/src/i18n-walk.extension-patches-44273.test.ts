// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44273] A text an `objectExtensions` entry's `fieldPatches` writes on a base
// field is served on that field and translated at the field's own address, from
// the patching package's translations. The walk behind `os i18n extract` and
// `os i18n check` read an extension's `fields` only, so a patched label stayed
// in the source language in every locale and no check said so.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries } from './i18n-walk.js';

const ACCOUNT = {
  name: 'account',
  label: 'Account',
  pluralLabel: 'Accounts',
  fields: {
    industry: { type: 'text', label: 'Industry', inlineHelpText: 'What they do.' },
    type: {
      type: 'select',
      label: 'Type',
      options: [{ value: 'customer', label: 'Customer' }, { value: 'partner', label: 'Partner' }],
    },
    source: { type: 'select', label: 'Source', picklist: 'lead_source' },
  },
};

/** One extension that patches base fields and names the object itself. */
const EXTENSION = {
  extend: 'account',
  label: 'Client',
  pluralLabel: 'Clients',
  fieldPatches: {
    industry: { label: 'Sector', inlineHelpText: 'The market they sell into.' },
    type: { options: { customer: { label: 'Buyer' } } },
  },
};

/** The object keys with a text: a slot nobody wrote is neither extracted nor counted. */
const entries = (config: unknown) =>
  collectExpectedEntries(config, { warnedGroups: new Set() })
    .filter((e) => e.path[0] === 'objects' && e.sourceValue !== undefined)
    .map((e) => ({ ...e, path: e.path.join('.') }));
const texts = (config: unknown) => Object.fromEntries(entries(config).map((e) => [e.path, e.sourceValue]));
const patching = (fieldPatches: unknown, rest: object = {}) => ({ extend: 'account', fieldPatches, ...rest });

const PATCHED = {
  'objects.account.fields.industry.label': 'Sector',
  'objects.account.fields.industry.help': 'The market they sell into.',
  'objects.account.fields.type.options.customer': 'Buyer',
};

describe('collectExpectedEntries: texts fieldPatches write on a base field (#44273)', () => {
  it('emits exactly the patched texts for another package\'s object, and no key for the extension\'s own label', () => {
    const got = entries({ objectExtensions: [EXTENSION] });
    expect(Object.fromEntries(got.map((e) => [e.path, e.sourceValue]))).toEqual(PATCHED);
    // Authored text, so the coverage gate asks for its translation.
    expect(got.map((e) => e.inline)).toEqual(Object.values(PATCHED));
  });

  it('seeds the patched text on an object the stack defines, under the keys it already has', () => {
    expect(texts({ objects: [ACCOUNT], objectExtensions: [EXTENSION] }))
      .toEqual({ ...texts({ objects: [ACCOUNT] }), ...PATCHED });
  });

  it('emits them when a packages[] entry carries the extension', () => {
    const packages = [{ manifest: { id: 'com.acme.words', objectExtensions: [EXTENSION] } }];
    expect(texts({ packages })).toEqual(PATCHED);
    expect(texts({ objects: [ACCOUNT], packages })).toMatchObject(PATCHED);
  });

  it('asks nothing for a patch the registry does not apply', () => {
    const refused = patching({
      industri: { label: 'Typo' },
      type: { options: { supplier: { label: 'Supplier' } } },
      source: { options: { web: { label: 'Web' } } },
    });
    expect(texts({ objects: [ACCOUNT], objectExtensions: [refused] })).toEqual(texts({ objects: [ACCOUNT] }));
  });

  it('asks for no text of an unseen owner field: no label the patch omits, no description', () => {
    expect(texts({ objectExtensions: [patching({ industry: { description: 'D' } })] })).toEqual({});
  });

  it('asks for a patched placeholder, whether or not the stack defines the object (#47115)', () => {
    const objectExtensions = [patching({ industry: { placeholder: 'Steel' } })];
    const key = { 'objects.account.fields.industry.placeholder': 'Steel' };
    expect(texts({ objectExtensions })).toEqual(key);
    expect(texts({ objects: [ACCOUNT], objectExtensions })).toEqual({ ...texts({ objects: [ACCOUNT] }), ...key });
  });

  it('asks for a patched description only where the field has no help text of its own', () => {
    const described = patching({ industry: { description: 'D' }, type: { description: 'D' } });
    const got = texts({ objects: [ACCOUNT], objectExtensions: [described] });
    expect(got['objects.account.fields.industry.help']).toBe('What they do.');
    expect(got['objects.account.fields.type.help']).toBe('D');
  });

  it('takes the higher priority of two patches, slot by slot, object in the stack or not', () => {
    const packages = [
      { manifest: { id: 'com.acme.a', objectExtensions: [patching({ industry: { label: 'High' } }, { priority: 300 })] } },
      { manifest: { id: 'com.acme.b', objectExtensions: [patching({ industry: { label: 'Low', inlineHelpText: 'H' } })] } },
    ];
    const expected = { 'objects.account.fields.industry.label': 'High', 'objects.account.fields.industry.help': 'H' };
    expect(texts({ packages })).toEqual(expected);
    expect(texts({ objects: [ACCOUNT], packages })).toMatchObject(expected);
  });

  it('folds a patch with a package that replaces the field whole, in priority order', () => {
    const stack = (patchPriority: number) => ({
      objects: [ACCOUNT],
      packages: [
        { manifest: { id: 'com.acme.a', objectExtensions: [patching({ industry: { label: 'Patched' } }, { priority: patchPriority })] } },
        { manifest: { id: 'com.acme.b', objectExtensions: [{ extend: 'account', fields: { industry: { type: 'text', label: 'Replaced' } } }] } },
      ],
    });
    expect(texts(stack(100))['objects.account.fields.industry.label']).toBe('Replaced');
    expect(texts(stack(300))['objects.account.fields.industry.label']).toBe('Patched');
  });
});
