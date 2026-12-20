// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A host's refusal to save or publish an agent for its plan, in the user's
 * language.
 *
 * The metadata write doors take no locale, so the host cannot word the
 * refusal in the console's language. It names the reason instead
 * (`details.reason`, one of `AiAgentSaveRefusalReasonSchema` in
 * `@objectstack/spec/api`), the client carries it as `MetadataError.reason`,
 * and this module words it, as the background panel words the background
 * switch's refusal. A refusal with no reason, or one this console does not
 * know, answers `undefined`: the caller shows the host's own `message`.
 */

import type { AiAgentSaveRefusalReason } from '@objectstack/spec/api';
import { t } from './i18n.js';

const KEYS = {
  free_plan: 'engine.agentSave.refused.freePlan',
} as const satisfies Record<AiAgentSaveRefusalReason, string>;

/** The localized sentence for a refusal's named plan reason, or `undefined` when it named none this console words. */
export function agentSaveRefusalSentence(error: unknown, locale: string): string | undefined {
  const reason = (error as { reason?: unknown } | null | undefined)?.reason;
  if (typeof reason !== 'string' || !Object.prototype.hasOwnProperty.call(KEYS, reason)) return undefined;
  return t(KEYS[reason as AiAgentSaveRefusalReason], locale);
}
