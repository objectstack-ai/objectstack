/**
 * #40029 — the pin readers judge an answer with `@objectstack/spec/api`
 * schemas that load on demand (`loadDraftPinSchemas`), and take them as a
 * PARAMETER rather than module state (seat ruling A on #40029). So a pin is
 * never read unparsed: a call without the loaded schemas does not compile,
 * and a call forced past the compiler throws instead of answering.
 */

import { describe, it, expect } from 'vitest';
import { GetMetaItemLayeredResponseSchema, GetMetaItemResponseSchema, MetadataConflictErrorSchema } from '@objectstack/spec/api';
import { draftPinOf, loadDraftPinSchemas, publishedPinOf } from './draftVersionGuard';

describe('the pin readers take the loaded spec schemas (#40029)', () => {
  it('loads the spec\'s own schemas, the same objects `@objectstack/spec/api` serves', async () => {
    const schemas = await loadDraftPinSchemas();
    expect(schemas.GetMetaItemResponseSchema).toBe(GetMetaItemResponseSchema);
    expect(schemas.GetMetaItemLayeredResponseSchema).toBe(GetMetaItemLayeredResponseSchema);
    expect(schemas.MetadataConflictErrorSchema).toBe(MetadataConflictErrorSchema);
  });

  it('a call without the schemas does not compile, and throws loudly when forced', () => {
    // @ts-expect-error — the schemas are the first parameter, so the old one-argument call is refused.
    expect(() => draftPinOf({ version: 'v1' })).toThrow(/loadDraftPinSchemas/);
    // @ts-expect-error — the same for the published-row reader.
    expect(() => publishedPinOf({ overlayVersion: 'v1' })).toThrow(/loadDraftPinSchemas/);
    // @ts-expect-error — `undefined` is not the schemas either.
    expect(() => publishedPinOf(undefined, { overlayVersion: 'v1' })).toThrow(/loadDraftPinSchemas/);
  });
});
