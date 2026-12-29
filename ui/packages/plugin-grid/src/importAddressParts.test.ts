/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under the Apache-2.0 license.
 */

/** The parts of an address as import targets (objectstack#44370). */
import { describe, it, expect } from 'vitest';
import { AddressValueSchema } from '@objectstack/spec/data';
import { builtInLocales } from '@object-ui/i18n/locales';
import {
  addressPartLabels, assembleAddressParts, isTargetTaken, suggestImportTargets, withAddressParts, writtenFields,
} from './importAddressParts';

const LABELS = addressPartLabels((key) => key);
const NAME = { name: 'full_name', label: 'Name', type: 'text' };
const MAILING = { name: 'mailing_address', label: 'Mailing Address', type: 'address' };
const BILLING = { name: 'billing_address', label: 'Billing Address', type: 'address' };
const PARTS = ['street', 'city', 'state', 'postalCode', 'country'];
const targets = withAddressParts([NAME, MAILING], LABELS);

const suggested = (headers: string[], fields: typeof targets, rows?: string[][]) =>
  Object.fromEntries(suggestImportTargets(headers, fields, rows).flatMap((s) => (s.fieldName ? [[headers[s.columnIndex], s.fieldName]] : [])));

describe('withAddressParts', () => {
  it('lists the parts behind their field, and none for a field that takes no part', () => {
    expect(targets.map((f) => f.name)).toEqual(['full_name', 'mailing_address', ...PARTS.map((p) => `mailing_address.${p}`)]);
    expect(targets[3]).toMatchObject({ label: 'Mailing Address › City', type: 'text' });
    for (const field of [NAME, { ...MAILING, multiple: true }, { ...MAILING, matchOnly: true }]) {
      expect(withAddressParts([field], LABELS)).toEqual([field]);
    }
  });

  it('every offered part is one the address value declares', () => {
    expect(AddressValueSchema.safeParse(Object.fromEntries(PARTS.map((p) => [p, 'x']))).success).toBe(true);
    expect(AddressValueSchema.safeParse({ stret: 'x' }).success).toBe(false);
  });

  it('labels them as the address form does, and the English fallback is its English text', () => {
    const english = builtInLocales.en.fields.address as Record<string, string>;
    expect(LABELS).toEqual(PARTS.map((p) => english[p]));
    expect(addressPartLabels((key) => `<${key}>`)[1]).toBe('<fields.address.city>');
  });
});

describe('a field is mapped whole or by its parts', () => {
  const taken = (name: string, used: string[]) => isTargetTaken(targets.find((f) => f.name === name)!, new Set(used));

  it('a mapped part closes the field, a mapped field closes its parts, and other parts stay open', () => {
    expect(taken('mailing_address', ['mailing_address.city'])).toBe(true);
    expect(taken('mailing_address.city', ['mailing_address'])).toBe(true);
    expect(taken('mailing_address.city', ['mailing_address.city'])).toBe(true);
    expect(taken('mailing_address.street', ['mailing_address.city', 'full_name'])).toBe(false);
  });

  it('a mapped part counts as its field', () => {
    expect([...writtenFields(['full_name', 'mailing_address.city'], targets)]).toEqual(['full_name', 'mailing_address']);
  });
});

describe('suggestImportTargets', () => {
  it('maps the headings the import template gives, and leaves its blank address column alone', () => {
    const headers = ['Name', 'Mailing Address', ...PARTS.map((p) => `mailing_address.${p}`)];
    expect(suggested(headers, targets)).toEqual({
      Name: 'full_name', ...Object.fromEntries(PARTS.map((p) => [`mailing_address.${p}`, `mailing_address.${p}`])),
    });
  });

  it('reads the field label and the part label together, and the part label alone for one address', () => {
    expect(suggested(['Mailing Address City', 'Name'], targets)).toEqual({ 'Mailing Address City': 'mailing_address.city', Name: 'full_name' });
    expect(suggested(['Name', 'Street', 'City', 'Country'], targets)).toEqual({
      Name: 'full_name', Street: 'mailing_address.street', City: 'mailing_address.city', Country: 'mailing_address.country',
    });
  });

  it('leaves a bare part label alone when two addresses are offered', () => {
    expect(suggested(['Name', 'City'], withAddressParts([NAME, MAILING, BILLING], LABELS))).toEqual({ Name: 'full_name' });
  });

  it('a field of the object keeps a column over a part of the same name', () => {
    const city = { name: 'city', label: 'City', type: 'text' };
    expect(suggested(['City'], withAddressParts([MAILING, city], LABELS))).toEqual({ City: 'city' });
  });

  it('a file that names the address as one column maps it whole, as before', () => {
    expect(suggested(['Name', 'Mailing Address'], targets)).toEqual({ Name: 'full_name', 'Mailing Address': 'mailing_address' });
  });
});

describe('assembleAddressParts', () => {
  it('puts the filled parts into one value and leaves an all-blank address unset', () => {
    expect(assembleAddressParts(
      { full_name: 'Ada', 'mailing_address.street': ' 1 Main St ', 'mailing_address.city': '' }, targets,
    )).toEqual({ full_name: 'Ada', mailing_address: { street: '1 Main St' } });
    expect(assembleAddressParts({ full_name: 'Ada', 'mailing_address.city': ' ' }, targets)).toEqual({ full_name: 'Ada' });
  });
});
