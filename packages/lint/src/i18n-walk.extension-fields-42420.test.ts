// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#42420] A field an `objectExtensions` entry adds to an object is served on
// that object and translated at `objects.<target>.fields.<field>.…`, the
// address of the object's own fields. The walk behind `os i18n extract` and
// `os i18n check` read `objects[].fields` only, so an extension field's label
// was never extracted and stayed in the source language in every locale. It
// now reads both, through one emitter, whether or not the stack defines the
// target object.

import { describe, it, expect } from 'vitest';
import { collectExpectedEntries } from './i18n-walk.js';

const TIER = {
  type: 'select',
  label: 'Tier',
  description: 'How the account is ranked.',
  placeholder: 'Pick a tier',
  options: [{ value: 'gold', label: 'Gold' }, { value: 'basic', label: 'basic' }],
};

const ACCOUNT = { name: 'account', label: 'Account', fields: { name: { type: 'text', label: 'Name' } } };
const EXTENSION = { extend: 'account', fields: { tier: TIER } };

const entries = (config: unknown) =>
  collectExpectedEntries(config, { warnedGroups: new Set() })
    .filter((e) => e.path[0] === 'objects')
    .map((e) => ({ ...e, path: e.path.join('.') }));
const paths = (config: unknown) => entries(config).map((e) => e.path);

const TIER_PATHS = [
  'objects.account.fields.tier.label',
  'objects.account.fields.tier.help',
  'objects.account.fields.tier.placeholder',
  'objects.account.fields.tier.options.gold',
  'objects.account.fields.tier.options.basic',
];

describe('collectExpectedEntries — fields an objectExtensions entry adds (#42420)', () => {
  it('emits an extension-only stack\'s field, and no other key of the target object', () => {
    expect(paths({ objectExtensions: [EXTENSION] })).toEqual(TIER_PATHS);
  });

  it('emits the same entries for an extension field as for an object\'s own', () => {
    const own = { ...ACCOUNT, fields: { ...ACCOUNT.fields, tier: TIER } };
    expect(entries({ objects: [ACCOUNT], objectExtensions: [EXTENSION] })).toEqual(entries({ objects: [own] }));
  });

  it('emits it when a packages[] entry carries the extension, object in the stack or not', () => {
    const packages = [{ manifest: { id: 'com.acme.rank', objectExtensions: [EXTENSION] } }];
    expect(paths({ packages })).toEqual(TIER_PATHS);
    expect(paths({ objects: [ACCOUNT], packages })).toEqual(expect.arrayContaining(TIER_PATHS));
  });

  it('emits `nullLabel` only for a field that authors one (#45528)', () => {
    const limits = {
      name: 'limits',
      label: 'Limits',
      fields: {
        credit_limit: { type: 'currency', label: 'Credit Limit', nullLabel: 'Unlimited' },
        revenue: { type: 'currency', label: 'Revenue' },
      },
    };
    const words = entries({ objects: [limits] }).filter((e) => e.path.endsWith('.nullLabel'));
    expect(words).toMatchObject([
      { path: 'objects.limits.fields.credit_limit.nullLabel', sourceValue: 'Unlimited', inline: 'Unlimited' },
    ]);
  });

  it('emits one key for a field both declare, seeded from the extension that replaces it', () => {
    const redeclared = { extend: 'account', fields: { name: { type: 'text', label: 'Legal Name' } } };
    const labels = entries({ objects: [ACCOUNT], objectExtensions: [redeclared] })
      .filter((e) => e.path === 'objects.account.fields.name.label');
    expect(labels).toMatchObject([{ sourceValue: 'Legal Name', inline: 'Legal Name' }]);
  });

  it('seeds a field two packages add from the higher priority', () => {
    const ext = (label: string, priority?: number) =>
      ({ extend: 'account', priority, fields: { tier: { type: 'text', label } } });
    const stack = {
      packages: [
        { manifest: { id: 'com.acme.a', objectExtensions: [ext('High', 300)] } },
        { manifest: { id: 'com.acme.b', objectExtensions: [ext('Default')] } },
      ],
    };
    expect(entries(stack).filter((e) => e.path.endsWith('.label'))).toMatchObject([{ sourceValue: 'High' }]);
  });
});
