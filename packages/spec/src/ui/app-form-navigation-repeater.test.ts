// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The app form's `navigation` row declares the field kind that matches the
// value it edits. `AppSchema.navigation` is an ARRAY of navigation items, and
// Studio's composite face reads any array value as `{}` — so a `composite`
// declaration rendered the property panel's Navigation field empty while the
// canvas counted the app's items. Studio's repeater face is the array kind: it
// renders one row per stored item.

import { describe, it, expect } from 'vitest';
import { z } from 'zod';

import { appForm } from './app.metadata-form';
import { AppSchema } from './app.zod';

type Row = { field: string; type?: string };

function formRow(field: string): Row | undefined {
  for (const section of appForm.sections ?? []) {
    for (const f of section.fields ?? []) {
      if (typeof f === 'object' && f && (f as Row).field === field) return f as Row;
    }
  }
  return undefined;
}

describe('app form · navigation row', () => {
  it('AppSchema.navigation is an array — the value the row edits', () => {
    const json = z.toJSONSchema(AppSchema, { unrepresentable: 'any', io: 'input' }) as Record<string, any>;
    expect(json.properties.navigation.type).toBe('array');
  });

  it('is declared as a repeater, the face that renders an array value row by row', () => {
    expect(formRow('navigation')?.type).toBe('repeater');
  });

  it('never as a composite, whose face reads an array as an empty object', () => {
    const composites: string[] = [];
    const json = z.toJSONSchema(AppSchema, { unrepresentable: 'any', io: 'input' }) as Record<string, any>;
    for (const section of appForm.sections ?? []) {
      for (const f of section.fields ?? []) {
        const row = f as Row;
        if (row?.type === 'composite' && json.properties[row.field]?.type === 'array') composites.push(row.field);
      }
    }
    expect(composites).toEqual([]);
  });
});
