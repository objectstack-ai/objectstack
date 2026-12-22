// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42362] A field some group's `fields` list already names is not moved by a
// `{ field, group }` placement: the registry skips it (`listedSomewhere` in
// `registry-extension-placement.ts`). It shows once a `.custom` arrangement
// replaces the groups, because the list then no longer decides the field's
// section and the field's own `group` does.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries } from './i18n-walk.js';

/** The owner's group lists `tax_id`, a field another package adds. */
const ACCOUNT = {
  name: 'account',
  label: 'Account',
  fields: { name: { label: 'Name', type: 'text' } },
  fieldGroups: [{ key: 'basics', label: 'Basics', fields: ['name', 'tax_id'] }],
};

/** Adds `tax_id` and places it into a group of its own. */
const TAX = {
  extend: 'account',
  priority: 200,
  fields: { tax_id: { label: 'Tax ID', type: 'text' } },
  place: [{ group: { key: 'extra', label: 'Extra' } }, { field: 'tax_id', group: 'extra' }],
};

/** A later package declares the field again, in a group of its own choice. */
const REDECLARES = {
  extend: 'account',
  priority: 250,
  fields: { tax_id: { label: 'Tax ID', type: 'text', group: 'main' } },
};

const custom = (fieldGroups: any[]) => ({ extend: 'account', priority: 300, fieldGroups });

const headings = (...extensions: any[]) =>
  collectExpectedEntries(
    {
      objects: [ACCOUNT],
      packages: [
        { manifest: { id: 'com.acme.crm', objects: [ACCOUNT] } },
        ...extensions.map((ext, i) => ({ manifest: { id: `com.acme.m${i}`, objectExtensions: [ext] } })),
      ],
    },
    { warnedGroups: new Set() },
  )
    .filter((e) => e.source === 'section')
    .map((e) => e.path.join('.').replace('objects.account._sections.', '').replace('.label', ''));

describe('collectExpectedEntries: a placement of a field a group already lists (#42362)', () => {
  it('asks for no heading the page does not draw', () => {
    const arrangement = custom([
      { key: 'basics', label: 'Basics', fields: ['name'] },
      { key: 'extra', label: 'Extra' },
    ]);
    expect(headings(TAX, arrangement)).toEqual(['basics']);
  });

  it('asks for the heading the field stays under', () => {
    expect(headings(TAX, REDECLARES, custom([{ key: 'main', label: 'Main' }]))).toEqual(['main']);
  });

  it('asks for that heading and not for the placed group\'s, where the arrangement holds both', () => {
    const arrangement = custom([{ key: 'main', label: 'Main' }, { key: 'extra', label: 'Extra' }]);
    expect(headings(TAX, REDECLARES, arrangement)).toEqual(['main']);
  });

  it('is unchanged without an arrangement: the list decides', () => {
    expect(headings(TAX)).toEqual(['basics']);
  });
});
