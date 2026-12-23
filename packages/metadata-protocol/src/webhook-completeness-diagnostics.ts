// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The served `_diagnostics` of a webhook that can never fire (ADR-0078,
 * functional completeness).
 *
 * A webhook with no `triggers` parses, so its schema verdict is `valid: true`,
 * while the dispatcher drops it at every subscription refresh and says so only
 * in the server log (`webhook/without-triggers`). `os validate` refuses the
 * same body through the shared predicate `checkWebhookCompleteness`; the reads
 * now ask that predicate too, so the webhook's editor and the Diagnostics page
 * report what the log reports, under the same rule id.
 *
 * A webhook that is switched off (`isActive: false`) gets no finding: the
 * dispatcher reads active subscriptions only and says nothing about it, and
 * the rule itself names that key as the way to turn a webhook off.
 *
 * A READ verdict only: no write, publish or delete door consults it. The boot
 * load does not either: its line says a stored row fails the spec schema,
 * which such a webhook does not, and the dispatcher logs that row itself.
 *
 * On a DRAFT the finding is a warning. A draft's `_diagnostics` state what
 * publishing it would refuse, and publishing this webhook is not refused, so
 * `valid` stays as the schema and the publish answer it
 * ({@link webhookFindingsAsDraftWarnings}).
 */

import { WEBHOOK_WITHOUT_TRIGGERS, checkWebhookCompleteness } from '@objectstack/spec/kernel';
import type { MetadataValidationResult } from '@objectstack/spec/kernel';
import { pluralToSingular } from '@objectstack/spec/shared';

/**
 * `diagnostics` of `item`, with the predicate's findings added to `errors[]`
 * (so `valid` is false) when `item` is an active webhook that can never fire.
 * Each entry's `code` is the rule id; its text is the rule's own and quotes no
 * value of the item. Anything else gets `diagnostics` itself back: another
 * type, a webhook with nothing to report, and an item with no schema verdict.
 */
export function withWebhookCompletenessFindings(
    type: string,
    item: unknown,
    diagnostics: MetadataValidationResult | undefined,
): MetadataValidationResult | undefined {
    if (!diagnostics || pluralToSingular(type) !== 'webhook') return diagnostics;
    if ((item as { isActive?: unknown } | null | undefined)?.isActive === false) return diagnostics;
    const findings = checkWebhookCompleteness(item);
    if (findings.length === 0) return diagnostics;
    return {
        ...diagnostics,
        valid: false,
        errors: [
            ...(diagnostics.errors ?? []),
            ...findings.map(({ path, message, rule }) => ({ path, message, code: rule })),
        ],
    };
}

/**
 * The same verdict as a draft states it: the predicate's findings moved from
 * `errors[]` to `warnings[]`, and `valid` false only for what else is there.
 * A verdict that carries none of them is handed back as it is.
 */
export function webhookFindingsAsDraftWarnings(
    diagnostics: MetadataValidationResult | undefined,
): MetadataValidationResult | undefined {
    const findings = diagnostics?.errors?.filter(({ code }) => code === WEBHOOK_WITHOUT_TRIGGERS) ?? [];
    if (!diagnostics || findings.length === 0) return diagnostics;
    const { errors = [], warnings = [], ...rest } = diagnostics;
    const refusals = errors.filter(({ code }) => code !== WEBHOOK_WITHOUT_TRIGGERS);
    return {
        ...rest,
        valid: refusals.length === 0,
        ...(refusals.length > 0 ? { errors: refusals } : {}),
        warnings: [...warnings, ...findings],
    };
}
