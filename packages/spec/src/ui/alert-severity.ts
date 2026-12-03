// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

/**
 * The closed severity set of a declared notice — ONE source for the two
 * surfaces that draw one:
 *
 * - `record:alert`'s `severity` (`RecordAlertProps`, `component.zod.ts`), the
 *   banner a record page declares;
 * - each entry of an action's `notices` (`action-notices.ts`), the notice
 *   the dialog an action opens before it runs draws above its description.
 *
 * The action's notice reuses the record banner's vocabulary on purpose: an
 * author who knows one knows the other, and a renderer styles both from the
 * same four values. It lives in its own module because `component.zod.ts`
 * imports `action.zod.ts`, so the action side cannot read the set out of
 * `RecordAlertProps` without closing an import cycle; both mount this enum
 * instead, so the two can never drift into two dialects.
 *
 * Closed, and with NO schema default: a renderer falls back to `info` on an
 * omitted value, and an out-of-vocabulary value is an authoring mistake the
 * parse refuses rather than a style it absorbs.
 */
export const AlertSeveritySchema = z.enum(['info', 'warning', 'error', 'success']);
export type AlertSeverity = z.infer<typeof AlertSeveritySchema>;
