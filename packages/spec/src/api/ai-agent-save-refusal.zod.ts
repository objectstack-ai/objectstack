// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { ApiErrorSchema } from './contract.zod';
import { StandardErrorCode } from './errors.zod';

/**
 * A host's refusal to save or publish a customer-built agent for its plan.
 *
 * The metadata doors that write an agent (`saveMetaItem`, `publishMetaItem`,
 * `publishPackageDrafts`) take no locale, so a host that refuses an agent
 * write for its plan cannot word the refusal in the caller's language. It
 * names the reason instead, and the client words it, as a client words the
 * background switch's refusal (`AiAgentBackgroundRefusalReasonSchema`, whose
 * `free_plan` this spells the same way).
 *
 * **On the wire.** 403 PERMISSION_DENIED with `error.details.reason` one of
 * {@link AiAgentSaveRefusalReasonSchema}; `message` stays the host's own
 * sentence, which a client shows for a reason it does not know. Nothing is
 * written when the write is refused.
 *
 * **Producing it.** The host throws an error that declares `status: 403`,
 * `code: 'PERMISSION_DENIED'` and `reason`, a member of the list; every
 * metadata door answers that reason as `details.reason`
 * (`agentSaveRefusalReason` in `@objectstack/types`). A throw that declares
 * a reason outside the list keeps it off the wire.
 *
 * The open edition has no plan and never refuses an agent write for one.
 */

/**
 * Why a host refused to save or publish an agent.
 *
 * - `free_plan`: the organization's plan does not let customer-built agents
 *   be saved or published. Host-only.
 */
export const AiAgentSaveRefusalReasonSchema = lazySchema(() => z.enum([
  'free_plan',
]));

/** The `error` of an agent save or publish a host refused for its plan. */
export const AiAgentSaveRefusalErrorSchema = lazySchema(() => ApiErrorSchema.extend({
  code: StandardErrorCode.extract(['PERMISSION_DENIED']).describe('Error code'),
  httpStatus: z.literal(403).optional().describe('HTTP status of the response carrying this error'),
  details: z.object({
    reason: AiAgentSaveRefusalReasonSchema.describe('The named refusal'),
  }).describe('The reason the host refused the write'),
}));

export type AiAgentSaveRefusalReason = z.input<typeof AiAgentSaveRefusalReasonSchema>;
export type AiAgentSaveRefusalReasonParsed = z.infer<typeof AiAgentSaveRefusalReasonSchema>;
export type AiAgentSaveRefusalError = z.input<typeof AiAgentSaveRefusalErrorSchema>;
export type AiAgentSaveRefusalErrorParsed = z.infer<typeof AiAgentSaveRefusalErrorSchema>;
