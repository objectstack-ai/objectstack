// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42846] What the validator says of a `color` and of a `vector`'s length, in
 * the cases a record door cannot tell apart: the value of a readonly field, the
 * two ADR-0104 postures, and the caller's language. The doors themselves are in
 * `packages/rest/src/colour-vector-value-42846.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ValidationError, validateRecordInScope, type ValidateRecordOptions } from './record-validator.js';

const schema = (readonly = false) => ({
  fields: {
    tint: { type: 'color', label: 'Tint', readonly },
    emb: { type: 'vector', label: 'Embedding', dimensions: 2, readonly },
    loose: { type: 'vector', label: 'Loose', readonly },
  },
});

function verdict(data: Record<string, unknown>, options: ValidateRecordOptions = {}, readonly = false) {
  try {
    validateRecordInScope(schema(readonly), data, 'insert', 'include', options);
    return [];
  } catch (e) {
    return (e as ValidationError).fields;
  }
}
const codes = (...args: Parameters<typeof verdict>) => verdict(...args).map((f) => [f.field, f.code]);

afterEach(() => { vi.restoreAllMocks(); });

describe('[#42846] color', () => {
  it.each(['#abc', '#ABCD', '#aabbcc', '#AABBCCDD', '', '  ', null, undefined])('takes %j', (tint) => {
    expect(codes({ tint })).toEqual([]);
  });

  it.each(['red', 'aabbcc', '#ab', '#abcde', '#ggg', ' #abc', '#abc\n'])('refuses the text %j as invalid_format', (tint) => {
    expect(codes({ tint })).toEqual([['tint', 'invalid_format']]);
  });

  it.each([[7], [true], [{ r: 1 }], [['#abc']], [new Date(0)]])('refuses %j, which is no text, as invalid_type with the same sentence', (tint) => {
    const [refusal] = verdict({ tint });
    expect(refusal).toMatchObject({ field: 'tint', code: 'invalid_type' });
    expect(refusal!.message).toBe(verdict({ tint: 'red' })[0]!.message);
  });
});

describe('[#42846] vector length', () => {
  it('is the declared number of entries; a field that declares none takes any', () => {
    expect(codes({ emb: [1, 2], loose: [1, 2, 3] })).toEqual([]);
    expect(verdict({ emb: [1, 2, 3] })).toMatchObject([{ field: 'emb', code: 'invalid_shape', constraint: { dimensions: 2, actual: 3 } }]);
    expect(codes({ emb: [], loose: [] })).toEqual([['emb', 'invalid_shape']]);
  });

  it('is refused in either ADR-0104 posture; the shape itself keeps the posture it had', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const admitted: string[] = [];
    const warnFirst = { onAdmittedValueShapeViolation: (v: { field: string }) => { admitted.push(v.field); } };
    const strict = { valueShapeStrict: true };
    expect(codes({ emb: [1] }, warnFirst)).toEqual([['emb', 'invalid_shape']]);
    expect(codes({ emb: ['a'] }, warnFirst)).toEqual([['emb', 'invalid_shape']]);
    expect(admitted).toEqual([]);
    expect(codes({ emb: ['a', 'b'] }, warnFirst)).toEqual([]);
    expect(codes({ emb: '[1,2]' }, warnFirst)).toEqual([]);
    expect(admitted).toEqual(['emb', 'emb']);
    for (const emb of [['a'], ['a', 'b'], '[1,2]']) expect(codes({ emb }, strict)).toEqual([['emb', 'invalid_type']]);
  });
});

it('[#42846] a readonly field keeps to the shape, as an e-mail one does: no format, no length', () => {
  expect(codes({ tint: 'red', emb: [1, 2, 3] }, {}, true)).toEqual([]);
  expect(codes({ tint: 7 }, {}, true)).toEqual([['tint', 'invalid_type']]);
});

it.each([
  ['zh-CN', 'Tint必须是十六进制颜色,如 #ff0000(#rgb、#rgba、#rrggbb 或 #rrggbbaa)', 'Embedding必须是 2 个数字组成的列表(当前 1 个)'],
  ['ja-JP', 'Tintは #ff0000 のような 16 進数カラー(#rgb、#rgba、#rrggbb、#rrggbbaa)で入力してください', 'Embeddingは 2 個の数値のリストで入力してください(現在 1 個)'],
  ['es-ES', 'Tint debe ser un color hexadecimal como #ff0000 (#rgb, #rgba, #rrggbb o #rrggbbaa)', 'Embedding debe ser una lista de 2 números (actual: 1)'],
])('[#42846] both refusals speak %s', (locale, colour, length) => {
  expect(verdict({ tint: 'red', emb: [1] }, { messages: { locale } }).map((f) => f.message)).toEqual([colour, length]);
});
