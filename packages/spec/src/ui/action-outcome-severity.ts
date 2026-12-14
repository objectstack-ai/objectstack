// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import { AlertSeveritySchema } from './alert-severity';

/**
 * `ActionSchema.outcomeSeverity` — the tone the toast takes for each outcome
 * a handler answers (#40960, ruling B, record 7636978050).
 *
 * An `api` or `script` action that declares `outcomeMessages` reports which
 * named outcome happened, and the action's metadata carries the sentence for
 * each. Some of those outcomes are bad or so-so news — the webhook test's
 * `not_delivered`, an invitation created on a server with no mail
 * (`link_only`) — and until this key every one of them was shown in the green
 * success toast with a check mark, because nothing said which was which.
 *
 * ## A sibling map, not a field inside the message
 *
 * The key is a map from the same snake_case outcome name to one of the closed
 * set in `alert-severity.ts` (`info`, `warning`, `error`, `success`), the set
 * record banners and action notices already draw. The shape of
 * `outcomeMessages`, and every translation bundle keyed by it, stays as it
 * was: the tone is not translated, and a sentence never carries one.
 *
 * ## What it changes, and what it never does
 *
 * - An outcome with no entry here — and every action that declares none — is
 *   shown as `success`, exactly as before.
 * - The tone changes the toast's style only. The action still SUCCEEDED:
 *   `refreshAfter`, `onSuccess`, chains, undo and the returned result behave
 *   as for any success. A handler that must stop a chain answers a refusal
 *   instead, which takes the error path (and `errorMessage`).
 * - The console never infers a tone from the payload (`error`, `status`,
 *   `ok` …): the outcome name is the one fact it reads, and this map is the
 *   one place its tone is written.
 *
 * ## Refused where it could never be read
 *
 * {@link refuseStrayOutcomeSeverity}: a value outside the set (the enum), an
 * entry that names no `outcomeMessages` entry, and the key wherever
 * `outcomeMessages` itself is refused — a type with no server response, and
 * beside `resultDialog`. `operation: 'update'` is refused by the
 * declarative-update judge's table, beside `outcomeMessages`.
 *
 * Lives in its own module beside `action.zod.ts`, which is past the size this
 * repository lets a new concern grow into.
 */
export const ActionOutcomeSeveritySchema = z.record(SnakeCaseIdentifierSchema, AlertSeveritySchema);
export type ActionOutcomeSeverity = z.infer<typeof ActionOutcomeSeveritySchema>;

/** The key's describe, read by authors and agents from the JSON Schema. */
export const ACTION_OUTCOME_SEVERITY_DESCRIBE =
  'Toast tone per handler outcome, for type:\'api\' and type:\'script\' actions: keys are outcome names '
  + 'the action\'s `outcomeMessages` declares, values one of info, success, warning, error. An outcome with '
  + 'no entry is shown as success. The tone changes the toast\'s style only: the action still succeeded, so '
  + 'refresh, onSuccess, chains and undo run as for any success; when the work was NOT done, the handler '
  + 'answers a refusal (the error path) instead of an outcome. Not allowed where `outcomeMessages` is not.';

/**
 * Refuse an `outcomeSeverity` that parses clean and is never read. Each issue
 * sits at the key's own path, or at the stray entry's.
 *
 * `type` has already been defaulted to `'script'` when this runs, as for
 * `refuseInertOutcomeMessages`, and an `operation: 'update'` action is left to
 * the declarative-update judge, whose table names this key with the rewrite.
 */
export function refuseStrayOutcomeSeverity(
  data: {
    type?: string;
    operation?: unknown;
    outcomeMessages?: unknown;
    outcomeSeverity?: unknown;
    resultDialog?: unknown;
  },
  ctx: z.core.$RefinementCtx,
): void {
  const severity = data.outcomeSeverity;
  if (severity === undefined || severity === null || typeof severity !== 'object') return;
  if (data.operation !== undefined) return;

  if (data.type !== 'api' && data.type !== 'script') {
    ctx.addIssue({
      code: 'custom',
      path: ['outcomeSeverity'],
      message:
        '`outcomeSeverity` sets the toast tone for each `outcome` a server handler reports, and only '
        + "`type: 'api'` and `type: 'script'` actions have a server response that can report one — on a "
        + `\`type: '${data.type}'\` action the map would parse clean and never be read. Drop it.`,
    });
    return;
  }

  if (data.resultDialog !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['outcomeSeverity'],
      message:
        '`outcomeSeverity` is the tone of the success TOAST, and `resultDialog` suppresses that toast: the '
        + 'one-shot reveal opens an acknowledge-only dialog instead, so no tone would ever be shown. Drop '
        + '`outcomeSeverity`.',
    });
    return;
  }

  const messages = data.outcomeMessages;
  const declared = messages !== null && typeof messages === 'object'
    ? new Set(Object.keys(messages))
    : new Set<string>();
  for (const outcome of Object.keys(severity)) {
    if (declared.has(outcome)) continue;
    ctx.addIssue({
      code: 'custom',
      path: ['outcomeSeverity', outcome],
      message:
        `\`outcomeSeverity.${outcome}\` names no \`outcomeMessages\` entry: a tone is declared beside the `
        + 'sentence it styles. Add `outcomeMessages.' + outcome + '` with the sentence for that outcome, or '
        + 'drop this entry (or correct its spelling to an outcome the map declares).',
    });
  }
}
