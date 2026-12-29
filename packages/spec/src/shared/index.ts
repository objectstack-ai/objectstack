// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared Schemas and Utilities
 * Common schemas used across multiple modules
 */

export * from './identifiers.zod';
export { isSnakeCaseIdentifier } from './snake-case-identifier';
export * from './mapping.zod';
export * from './http.zod';
export * from './enums.zod';
export * from './metadata-types.zod';
// [#13612] `branded-types.zod` (the six branded identifier schemas) was retired
// under ADR-0049 enforce-or-remove — no schema ever composed a brand, so the
// promised compile-time safety was unobtainable. The real identifier contracts
// live at the surfaces themselves: inline regexes on object/field/flow names,
// bare `SnakeCaseIdentifierSchema` on app and position names.
export * from './suggestions.zod';
export * from './protocol-upgrade-guide';
// `suggestFieldType` lives apart from `suggestions.zod` so that module imports no
// schema: strict-object → suggestions → data/field.zod was the eager import
// cycle that crashed the `/api` and `/data` entries under OS_EAGER_SCHEMAS=1.
export * from './field-type-suggestion';
export * from './error-map.zod';
export * from './external-errors';
export * from './metadata-collection.zod';
// [#7894] The URL-spelling half of the metadata type key, split OUT of
// metadata-collection.zod's manifest-collection map. Read by the `/meta`
// boundary fold only.
export * from './metadata-url-spelling';
export * from './lazy-schema';
export * from './expression.zod';
export * from './protection.zod';
export * from './resilient-fetch';
// The closed standard-domain vocabulary (`iana_time_zone` / `iso_4217_currency`
// / `iso_3166_alpha2`) and its ONE membership predicate, shared by settings
// specifiers and object fields (maintainer ruling 2026-09-02). Declared here so
// `system/` and `data/` both reference one schema instead of carrying a copy.
export * from './value-domain.zod';
// The CLDR region → currency table and its lookup, read by plugin-auth (a new
// organization's default currency) and by the console's workspace prompt, so
// neither carries its own copy. Imports nothing.
export * from './region-currency';
// [#15676] The shared epoch-milliseconds INSTANT (`EpochMs`), and the first of
// the two structural exemptions ruling B of #14478 declares ON THE SCHEMA
// rather than in a gate ledger: a key whose value is this schema is an instant,
// not a duration, and `check:duration-unit-keys` recognises it structurally.
export * from './epoch.zod';
// [#18122] The closed DURATION vocabulary (`DurationMs` / `DurationSeconds`),
// the counterpart of the instant above and step ① of ruling A on #18115: a
// duration declares its unit either on its VALUE (one of these types) or as a
// token in its KEY NAME, and `check:duration-unit-keys` learns to read the
// first channel in step ② (#18123). Declared beside `epoch.zod` and exported
// the same way, so both reach consumers on the `@objectstack/spec/shared`
// subpath and neither widens the root entry.
export * from './duration.zod';
// The ONE token estimate (`estimateTokens`): a conservative, tokenizer-free
// estimate of a text's length in tokens, read by embedder-openai to refuse an
// input over a model's limit (knowledge chunking is to read it too, #37098),
// so no two readers measure the same text differently. It errs high on the
// sampled classes; random hex or base64 can estimate below its real count
// (the module's docblock). Pure; imports nothing.
export * from './token-estimate';
// The ONE structural equality for authored declarations (`deepEqualAuthored`):
// compose, the ADR-0087 conversion layer and the metadata plugin's residual
// extension judgement all ask "did the author write the same thing twice?",
// and must not answer it differently. Pure; imports nothing.
export * from './deep-equal';
// The window a `previousPeriod` comparison reads (`previousWindow`): whole
// calendar months step back by that many months, any other window by its number
// of days; and the days a window written with instants covers (`windowDays`). Read by the dataset executor and by the Console's object path, so
// neither carries its own rule. Pure; links no zod.
export * from './previous-window';
// The environment names the platform keeps for itself (`isPlatformEnvName`) and
// the one sentence that refuses them as a credential reference: read by the
// automation service before it reads the environment, and by the lint rule that
// reports such a name where it is written. Pure; imports nothing.
export * from './platform-env-names';
