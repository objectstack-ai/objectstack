// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47728: an expression that reads one part of an address field. What each
 * spelling does on the engine was measured with a SQLite database; the accepted
 * lists below are the spellings that saved and answered.
 */
import { describe, expect, it } from 'vitest';
import { AddressSchema } from '@objectstack/spec/data';
import { unknownAddressParts, unwrappedAddressPart } from './address-part-reads.js';
import { validateStackExpressions } from './validate-expressions.js';

const ADDR = new Set(['addr']);
const cel = (source: string) => ({ dialect: 'cel', source });

describe('#47728: a part an address does not have', () => {
  it.each([
    ['record.addr.?cty.orValue(null)', 'cty', 'city'],
    ['record.addr.country_code', 'country_code', 'countryCode'],
    ['record.addr.CountryCode', 'CountryCode', 'countryCode'],
    ['has(record.addr.zip) ? record.addr.zip : null', 'zip', 'postalCode'],
    ['previous.addr.province', 'province', 'state'],
    ['record.addr["cty"]', 'cty', 'city'],
    ['record.addr[?"cty"].orValue(null)', 'cty', 'city'],
    ['record.?addr.cty.orValue(null)', 'cty', 'city'],
    ['cel.bind(a, record.addr, a.?cty.orValue(null))', 'cty', 'city'],
    ['cel.bind(r, record, r.addr.cty)', 'cty', 'city'],
  ])('%s', (source, part, meant) => {
    const messages = unknownAddressParts(source, ADDR);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(`no part \`${part}\``);
    expect(messages[0]).toMatch(new RegExp(`Did you mean \`\\w+\\.addr\\.${meant}\`\\?$`));
  });

  it('names the parts and suggests nothing when no part is near', () => {
    const [message] = unknownAddressParts('record.addr.latitude', ADDR);
    expect(message).toContain('`street`, `city`, `state`, `postalCode`, `country`, `countryCode`, `formatted`.');
    expect(message).not.toContain('Did you mean');
  });

  it('accepts every part the schema declares', () => {
    for (const part of Object.keys(AddressSchema.shape)) {
      expect(unknownAddressParts(`record.addr.?${part}.orValue(null)`, ADDR), part).toEqual([]);
    }
  });

  it.each([
    'record.other.cty == "x"',
    'record.items.exists(record, record.addr.cty == "x")',
    'record.items.map(addr, addr.cty)',
    'cel.bind(record, {"addr": {"cty": 1}}, record.addr.cty)',
    'parent.addr.cty == "x"',
    'record.addr[record.part]',
    'record.addr.city.size() > 2',
    'record.addr == null',
    'record.addr.cty ==',
  ])('leaves alone: %s', (source) => {
    expect(unknownAddressParts(source, ADDR)).toEqual([]);
  });
});

describe('#47728: a field whose value is an unopened optional', () => {
  it.each([
    'record.addr.?city',
    'record.addr[?"city"]',
    'record.?addr.city',
    'record.?addr.?city',
    'record.name == "x" ? record.addr.?city : null',
    'record.addr.?city.or(record.addr.?country)',
    'dyn(record.addr.?city)',
    'cel.bind(a, record.addr, a.?city)',
    'cel.bind(c, record.addr.?city, c)',
  ])('refuses %s', (source) => {
    expect(unwrappedAddressPart(source, ADDR, true)).toContain('`record.addr.?city.orValue(null)`');
    expect(unwrappedAddressPart(source, ADDR, true)).toContain('a save that computes it is refused');
    expect(unwrappedAddressPart(source, ADDR, false)).toContain('the field reads `{}`');
  });

  it.each([
    'record.addr.?city.orValue(null)',
    'record.addr[?"city"].orValue(null)',
    'record.?addr.city.orValue(null)',
    'record.addr.?city.or(record.addr.?country).orValue(null)',
    'trim(record.addr.?city.orValue(""))',
    'record.addr.city',
    'record.addr["city"]',
    'has(record.addr.city) ? record.addr.city : null',
    'record.addr == null ? null : record.addr.city',
    'record.addr.?city.hasValue() ? record.addr.city : null',
    'record.addr.?city.hasValue()',
    'record.addr.?city.value()',
    'isBlank(trim(record.addr.?city.orValue(""))) ? null : trim(record.addr.city)',
    'cel.bind(a, record.addr, a.?city.orValue(null))',
    'cel.bind(c, record.addr.?city, c.orValue(null))',
  ])('accepts %s', (source) => {
    expect(unwrappedAddressPart(source, ADDR, true)).toBeUndefined();
  });
});

it('#47728: a part with no declared counterpart is given a way out, and not told that no record holds it', () => {
  const [message] = unknownAddressParts('record.addr.neighbourhood_code', ADDR);
  expect(message).toContain('Keep the value in one of these, or in a field of its own, and read that.');
  expect(message).not.toContain('can be saved');
});

describe('#47728: where the two are judged', () => {
  const errors = (object: Record<string, unknown>, stack: Record<string, unknown> = {}) =>
    validateStackExpressions({
      objects: [{
        name: 'shop',
        ...object,
        fields: { name: { type: 'text' }, addr: { type: 'address' }, ...(object.fields as object) },
      }],
      ...stack,
    }).filter((issue) => issue.severity === 'error');

  it.each([
    ['stored field', { fields: { c: { type: 'text', expression: cel('record.addr.cty') } } }],
    ['formula', { fields: { c: { type: 'formula', expression: cel('record.addr.cty') } } }],
    ['requiredWhen', { fields: { c: { type: 'text', requiredWhen: cel('record.addr.cty == "x"') } } }],
    ['readonlyWhen', { fields: { c: { type: 'text', readonlyWhen: cel('record.addr.cty == "x"') } } }],
    ['visibleWhen', { fields: { c: { type: 'text', visibleWhen: cel('record.addr.cty == "x"') } } }],
    ['settledWhen', { fields: { c: { type: 'date', settledWhen: cel('record.addr.cty == "x"') } } }],
    ['field uiReadonlyWhen', { fields: { c: { type: 'text', uiReadonlyWhen: cel('record.addr.cty == "x"') } } }],
    ['conditionalFormatting', { fields: { c: { type: 'text', conditionalFormatting: [{ condition: cel('record.addr.cty == "x"'), style: { color: 'red' } }] } } }],
    ['option visibleWhen', { fields: { c: { type: 'select', options: [{ value: 'a', label: 'A', visibleWhen: cel('record.addr.cty == "x"') }] } } }],
    ['object uiReadonlyWhen', { uiReadonlyWhen: cel('record.addr.cty == "x"') }],
    ['field group visibleWhen', { fieldGroups: [{ key: 'g', label: 'G', visibleWhen: cel('record.addr.cty == "x"') }] }],
    ['validation rule', { validations: [{ type: 'script', name: 'r', message: 'm', condition: cel('record.addr.cty == "x"') }] }],
    ['action', { actions: [{ name: 'go', type: 'script', visible: cel('record.addr.cty == "x"') }] }],
  ])('a wrong part: %s', (_site, object) => {
    const found = errors(object).filter((issue) => issue.message.includes('no part `cty`'));
    expect(found).toHaveLength(1);
  });

  it('a wrong part in a hook condition', () => {
    const found = errors({}, { hooks: [{ name: 'h', object: 'shop', events: ['beforeUpdate'], condition: cel('record.addr.cty == "x"') }] });
    expect(found.map((issue) => issue.message).join('\n')).toContain('no part `cty`');
  });

  it('an unopened optional on a stored field and on a formula', () => {
    const at = (type: string) => errors({ fields: { c: { type, expression: cel('record.addr.?city') } } });
    expect(at('text')).toEqual([expect.objectContaining({ where: "object 'shop' · field 'c' expression", source: 'record.addr.?city' })]);
    expect(at('text')[0].message).toContain('is refused');
    expect(at('formula')[0].message).toContain('reads `{}`');
  });

  it('accepts the taught spelling, and does not judge a field that is no address', () => {
    expect(errors({ fields: { c: { type: 'text', expression: cel('record.addr.?countryCode.orValue(null)') } } })).toEqual([]);
    expect(errors({ fields: { meta: { type: 'json' }, c: { type: 'text', expression: cel('record.meta.?cty') } } })).toEqual([]);
  });
});
