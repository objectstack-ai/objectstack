// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { CLOCK_TIME_VALUE_PATTERN, FILE_REFERENCE_ID_PATTERN, isFileRefusedValueShape } from './field-value-shapes';
import { ClockTimeValueSchema, FileReferenceIdValueSchema, FileRefusedValueSchema } from './field-value.zod';

// The zod-free predicates must answer what their schemas answer (#40029). The
// corpus walks every arm the schema judges: the container, the closed key set,
// each key's value, and the prototype a key may be read through.
const inherited = Object.create({ id: 'file_1', metadataRefused: true }) as object;
const inheritedExtra = Object.assign(Object.create({ name: 'a.pdf' }) as object, { id: 'file_1', metadataRefused: true });
const refusedCorpus: ReadonlyArray<readonly [string, unknown]> = [
  ['the refused value', { id: 'file_1', metadataRefused: true }],
  ['a 64-character id', { id: 'a'.repeat(64), metadataRefused: true }],
  ['a 65-character id', { id: 'a'.repeat(65), metadataRefused: true }],
  ['an empty id', { id: '', metadataRefused: true }],
  ['an id with a slash', { id: 'a/b', metadataRefused: true }],
  ['an id with a trailing newline', { id: 'abc\n', metadataRefused: true }],
  ['a numeric id', { id: 42, metadataRefused: true }],
  ['no id', { metadataRefused: true }],
  ['metadataRefused false', { id: 'file_1', metadataRefused: false }],
  ['metadataRefused "true"', { id: 'file_1', metadataRefused: 'true' }],
  ['no metadataRefused', { id: 'file_1' }],
  ['an extra key', { id: 'file_1', metadataRefused: true, name: 'a.pdf' }],
  ['an extra undefined key', { id: 'file_1', metadataRefused: true, url: undefined }],
  ['a resolved file value', { id: 'file_1', name: 'a.pdf', url: '/files/file_1' }],
  ['keys read through the prototype', inherited],
  ['an extra key inherited from the prototype', inheritedExtra],
  ['a bare id', 'file_1'],
  ['null', null],
  ['undefined', undefined],
  ['an array', [{ id: 'file_1', metadataRefused: true }]],
  ['a number', 7],
];

describe('isFileRefusedValueShape', () => {
  it.each(refusedCorpus)('agrees with FileRefusedValueSchema on %s', (_label, value) => {
    expect(isFileRefusedValueShape(value)).toBe(FileRefusedValueSchema.safeParse(value).success);
  });

  // The corpus cannot see the schema gaining a key (every extra-key row uses a
  // key both sides refuse today), so the closed key set the predicate holds is
  // pinned to the schema's own shape: a key added to or removed from
  // `FileRefusedValueSchema` reds this until the predicate follows.
  it('holds the closed key set FileRefusedValueSchema declares', () => {
    expect(Object.keys(FileRefusedValueSchema.shape)).toEqual(['id', 'metadataRefused']);
  });

  it('accepts the refused value (positive control: the corpus is not all refusals)', () => {
    expect(isFileRefusedValueShape({ id: 'file_1', metadataRefused: true })).toBe(true);
  });
});

describe('FILE_REFERENCE_ID_PATTERN', () => {
  it.each(['file_1', 'A-b_9', 'a'.repeat(64), 'a'.repeat(65), '', 'a b', 'é'])(
    'agrees with FileReferenceIdValueSchema on %j',
    (id) => {
      expect(FILE_REFERENCE_ID_PATTERN.test(id)).toBe(FileReferenceIdValueSchema.safeParse(id).success);
    },
  );
});

describe('CLOCK_TIME_VALUE_PATTERN', () => {
  it('answers what ClockTimeValueSchema answers for a string', () => {
    const accepted = ['00:00', '09:30', '23:59', '09:30:15', '09:30:15.250'];
    const refused = ['', '9:30', '24:00', '09:60', '09:30:60', '09:30Z', '09:30:15+08:00', ' 09:30', '2026-01-01T09:30'];
    for (const value of [...accepted, ...refused]) {
      expect(CLOCK_TIME_VALUE_PATTERN.test(value), value).toBe(ClockTimeValueSchema.safeParse(value).success);
    }
    expect(accepted.filter((value) => !CLOCK_TIME_VALUE_PATTERN.test(value))).toEqual([]);
    expect(refused.filter((value) => CLOCK_TIME_VALUE_PATTERN.test(value))).toEqual([]);
  });
});
