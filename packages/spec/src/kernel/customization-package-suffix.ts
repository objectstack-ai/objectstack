// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The suffix that names a base package's paired customization package:
 * `hotcrm` → `hotcrm.custom`, `com.example.showcase` →
 * `com.example.showcase.custom` (ADR-0146 D3; maintainer, verbatim:
 * 「同意 后缀改成 .custom」).
 *
 * Declared here, in a leaf with no imports, so the override declaration's own
 * refusal ("a pair is never a base", `override-declaration.zod.ts`) and the
 * pairing helpers in `customization-package.ts` read one spelling, and the
 * helpers reach it without reaching zod (`@objectstack/spec/browser-safe`,
 * #40029). ⛔ Never spell `'.custom'` anywhere else: import this constant or
 * ask a helper.
 */
export const CUSTOMIZATION_PACKAGE_SUFFIX = '.custom';
