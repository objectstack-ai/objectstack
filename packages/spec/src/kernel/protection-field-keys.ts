// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The top-level keys of the two raw shapes kernel splices into metadata
 * schemas, as zod-free lists (#40029): a browser's first load that only needs
 * to know WHICH keys a body carries for them (a review diff that leaves the
 * envelope out) reads these instead of `Object.keys(...)` of the shapes, whose
 * modules hold their zod schemas.
 *
 * ⛔ Not a second declaration of either shape. The shapes are the authority —
 * {@link MetadataProtectionFields} (`metadata-protection.zod.ts`) and
 * {@link OverrideDeclarationFields} (`override-declaration.zod.ts`);
 * `protection-field-keys.test.ts` holds each list equal to `Object.keys` of its
 * shape, in order, so a key added there and not here goes red.
 */

/** `Object.keys(MetadataProtectionFields)`: the ADR-0010 protection envelope. */
export const METADATA_PROTECTION_FIELD_KEYS = Object.freeze([
  '_lock',
  '_lockReason',
  '_lockSource',
  '_provenance',
  '_packageId',
  '_packageVersion',
  '_lockDocsUrl',
] as const);

/** `Object.keys(OverrideDeclarationFields)`: the ADR-0146 D2 override declaration. */
export const OVERRIDE_DECLARATION_FIELD_KEYS = Object.freeze(['overrides'] as const);
