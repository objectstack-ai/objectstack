// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { beforeEach, describe, expect, it } from 'vitest';
import { PhoneDigits } from '@objectstack/spec/data';
import { InMemoryDriver } from './memory-driver.js';

describe('PhoneDigits on the in-memory driver', () => {
  let driver: InMemoryDriver;
  beforeEach(async () => {
    driver = new InMemoryDriver();
    for (const [id, phone] of [
      ['bare', '+12025550133'], ['hyphens', '+1 202-555-0112'], ['brackets', '(202) 555.0133'],
      ['extension', '202x555-0133'], ['none', null],
    ]) await driver.create('people', { id, phone });
  });
  const find = async (where: unknown) =>
    (await driver.find('people', { where } as never)).map((row) => String((row as { id: unknown }).id)).sort();

  it.each([
    ['2025550133', ['bare', 'brackets']],
    ['12025550133', ['bare']],
    ['2025550112', ['hyphens']],
    ['2025550199', []],
  ])('%s', async (digits, found) => {
    const where = { phone: { $icontains: PhoneDigits.of(digits) } };
    expect(await find(where)).toEqual(found);
    expect(await find({ $or: [{ id: 'nobody' }, where] })).toEqual(found);
  });

  it('a copy without the brand is refused, as any object is', async () => {
    await expect(find({ phone: { $icontains: { digits: '202' } } })).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
  });
});
