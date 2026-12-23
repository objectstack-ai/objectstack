// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #41482 — `record:related_list` takes the surface choice `object-metric`
// already declares: `variant`, `card` | `bare`.

import { describe, expect, it } from 'vitest';
import { ComponentPropsMap, RecordRelatedListProps } from './component.zod';

const BASE = { objectName: 'task', relationshipField: 'account_id' } as const;
const parse = (extra: Record<string, unknown>) => RecordRelatedListProps.safeParse({ ...BASE, ...extra });

describe('record:related_list.variant (#41482)', () => {
  it.each(['card', 'bare'] as const)('%s parses and is kept', (variant) => {
    const r = parse({ variant });
    expect(r.success).toBe(true);
    expect(r.data).toHaveProperty('variant', variant);
  });

  it('absent stays absent: the renderer owns the default', () => {
    const r = parse({});
    expect(r.success).toBe(true);
    expect(r.data).not.toHaveProperty('variant');
  });

  it('any other word is refused at the key', () => {
    const r = parse({ variant: 'flat' });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => ({ code: i.code, path: i.path }))).toEqual([
      { code: 'invalid_value', path: ['variant'] },
    ]);
  });

  it('offers exactly the words of `object-metric.variant`', () => {
    expect(RecordRelatedListProps.shape.variant.unwrap().options)
      .toEqual(ComponentPropsMap['object-metric'].shape.variant.unwrap().options);
  });
});
