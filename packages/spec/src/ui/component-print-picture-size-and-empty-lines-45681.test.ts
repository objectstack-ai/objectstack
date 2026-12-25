// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #45681 — two keys for a printed record page.
 *
 * `imageSize` on a `record:details` section: the pictures of its image fields
 * as thumbnails or large. `hideEmpty` on `record:line_items`: the block and its
 * title are left out when it has no line, which only a read-only block may ask
 * for, because an editable one holds the Add button for the first line.
 *
 * A refusal here is a `ZodError`: no HTTP door parses this props bag, so its
 * issues carry `code` and `path` and no ADR-0112 `status`.
 */

import { describe, expect, it } from 'vitest';

import { RecordDetailsProps, RecordLineItemsProps } from './component.zod';

const details = (section: Record<string, unknown>) => RecordDetailsProps.safeParse({ sections: [section] });

const LINE_ITEMS = {
  childObject: 'crm_invoice_line',
  relationshipField: 'invoice',
  columns: [{ name: 'quantity' }],
} as const;

describe('record:details sections[].imageSize', () => {
  it.each(['small', 'large'])('accepts `%s`, beside `fields` and beside `group`', (imageSize) => {
    expect(details({ fields: ['pictures'], imageSize }).success).toBe(true);
    expect(details({ group: 'evidence', imageSize }).success).toBe(true);
  });

  it('stays absent when the author says nothing: the default is the renderer\'s', () => {
    expect(RecordDetailsProps.parse({ sections: [{ fields: ['pictures'] }] }).sections![0]).not.toHaveProperty('imageSize');
  });

  it.each(['medium', 'Large', 200])('refuses %j, at the key', (imageSize) => {
    const result = details({ fields: ['pictures'], imageSize });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((issue) => [issue.code, issue.path])).toEqual([
      ['invalid_value', ['sections', 0, 'imageSize']],
    ]);
  });

  it('is refused beside `group: \'*\'`, which is written alone', () => {
    expect(details({ group: '*', imageSize: 'large' }).error!.issues[0]!.path).toEqual(['sections', 0, 'imageSize']);
  });
});

describe('record:line_items hideEmpty', () => {
  it('accepts it beside `readonly: true`', () => {
    expect(RecordLineItemsProps.safeParse({ ...LINE_ITEMS, readonly: true, hideEmpty: true }).success).toBe(true);
  });

  it.each([{}, { readonly: false }])('refuses it with %j, at `hideEmpty`, and names the fix', (rest) => {
    const result = RecordLineItemsProps.safeParse({ ...LINE_ITEMS, ...rest, hideEmpty: true });
    expect(result.success).toBe(false);
    expect(result.error!.issues).toHaveLength(1);
    expect(result.error!.issues[0]).toMatchObject({ code: 'custom', path: ['hideEmpty'] });
    expect(result.error!.issues[0]!.message).toContain('`readonly: true`');
  });

  it('`hideEmpty: false` says what is drawn anyway, so it needs nothing beside it', () => {
    expect(RecordLineItemsProps.safeParse({ ...LINE_ITEMS, hideEmpty: false }).success).toBe(true);
  });
});
