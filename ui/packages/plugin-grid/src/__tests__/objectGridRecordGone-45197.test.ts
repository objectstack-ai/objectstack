/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#45197 — only a read by id that finds nothing says a record is gone. */
import { describe, it, expect, vi } from 'vitest';
import { recordIsGone } from '../objectGridRecordGone';

const answering = (answer: unknown) => ({ findOne: vi.fn(async () => answer) }) as any;

describe('recordIsGone (objectstack#45197)', () => {
  it('`null` for that id says gone; a record, or no answer, does not', async () => {
    const source = answering(null);
    expect(await recordIsGone(source, 'line', 7)).toBe(true);
    expect(source.findOne).toHaveBeenCalledWith('line', '7', { $select: ['id'] });
    expect(await recordIsGone(answering({ id: '7' }), 'line', '7')).toBe(false);
    expect(await recordIsGone(answering(undefined), 'line', '7')).toBe(false);
  });

  it('asks nothing it cannot ask: no object, no id, no source', async () => {
    const source = answering(null);
    expect(await recordIsGone(source, undefined, '7')).toBe(false);
    expect(await recordIsGone(source, 'line', undefined)).toBe(false);
    expect(await recordIsGone(null, 'line', '7')).toBe(false);
    expect(source.findOne).not.toHaveBeenCalled();
  });
});
