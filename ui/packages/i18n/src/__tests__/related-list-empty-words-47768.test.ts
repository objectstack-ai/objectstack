// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47768 — a related list with no rows says what a list page says.
 *
 * The list draws whatever the reader may see, so zero rows means either that
 * the record has none or that the reader may see none. The sentence has to be
 * true in both cases, and the same for every reader, so that it never tells
 * anybody that hidden records exist. The list page already has that sentence.
 */
import { describe, expect, it } from 'vitest';
import { builtInLocales } from '../locales';

describe('the empty sentence of a related list', () => {
  it.each(Object.entries(builtInLocales))('%s: is the one the list page uses', (_tag, pack) => {
    expect(pack.detail.noRelatedRecords).toBe(pack.list.noneVisibleTitle);
  });
});
