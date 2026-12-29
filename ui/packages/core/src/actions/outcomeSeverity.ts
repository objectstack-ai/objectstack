/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { Action as SpecActionInput } from '@objectstack/spec/ui';
import { readActionPayload } from './actionResponse.js';

/** The four toast types the runner's `ToastHandler` takes. */
export type OutcomeToastTone = 'success' | 'info' | 'warning' | 'error';

const TONES: ReadonlySet<string> = new Set<OutcomeToastTone>(['success', 'info', 'warning', 'error']);

/**
 * The tone the action's author declared for the outcome the handler answered
 * (`ActionSchema.outcomeSeverity`, objectstack#40960, ruling B, record
 * 7636978050), or `undefined` when none is declared — the caller then shows
 * the toast as it always did, `success`.
 *
 * The outcome is the top-level `outcome` of the handler's answer
 * (`readActionPayload`), the same fact `composeSuccessMessage` picks the
 * sentence by, so the sentence and its tone are always the same entry's.
 *
 * ⛔ No other payload field is read: a tone is never inferred from `error`,
 * `status` or `ok` (ruling term 5). The spec refuses a value outside the four
 * at publish; a value that reached the runner some other way is not a tone,
 * so it is ignored rather than handed to the toast host.
 */
export function declaredOutcomeSeverity(
  action: { outcomeSeverity?: SpecActionInput['outcomeSeverity'] },
  data: unknown,
): OutcomeToastTone | undefined {
  const map: unknown = action.outcomeSeverity;
  if (!map || typeof map !== 'object') return undefined;
  const payload = readActionPayload(data);
  const outcome = payload && typeof payload === 'object'
    ? (payload as { outcome?: unknown }).outcome
    : undefined;
  if (typeof outcome !== 'string' || !Object.prototype.hasOwnProperty.call(map, outcome)) return undefined;
  const tone = (map as Record<string, unknown>)[outcome];
  return typeof tone === 'string' && TONES.has(tone) ? (tone as OutcomeToastTone) : undefined;
}
