// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D6] Which credential admitted a decision: the fact the decision
 * doors hand the approvals service, and the service hands the automation
 * engine beside the decider (`ResumeSignal.deciderCredential`), where a
 * person's decision ends the run's agent chain.
 *
 * Ruled (ruling record 7640870663, 「登录和邮件链接算，密钥不算」): a decision
 * made in a signed-in session or through an action link is a person's; one
 * made with a person's API key is not. The decision routes admit a key as they
 * admit a session, and a key resolves to the person who holds it, so the
 * envelope alone cannot tell them apart: the door that admitted the decision
 * says which it was, by marking the context it hands `decide()` with
 * `APPROVAL_DECIDER_CREDENTIAL` (`@objectstack/spec/contracts`).
 *
 *  - The REST approve and reject routes (`@objectstack/rest`) mark `'session'`
 *    or `'api_key'`, from the credential the shared request resolver told them
 *    admitted the caller.
 *  - The action-link redemption ({@link ApprovalService.redeemActionToken})
 *    marks `'action_link'` on the context it decides as the link's approver.
 *
 * A context with no mark tells nothing, and the engine keeps the chain. The
 * mark is a symbol key: no transport produces one, so a request cannot name
 * it.
 *
 * Kept out of `approval-service.ts` (a new concern beside a file far past the
 * size where new concerns get their own module); the service asks
 * {@link deciderCredentialOf} beside the decider it hands the engine.
 */

import { APPROVAL_DECIDER_CREDENTIAL, type DeciderCredential } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';

const CREDENTIALS: ReadonlySet<unknown> = new Set<DeciderCredential>(['session', 'action_link', 'api_key']);

/**
 * `context` with the door's credential mark: a copy, so the door's own
 * context object (which a request may memoise) is never written. `credential`
 * `undefined` leaves the context unmarked.
 */
export function withDeciderCredential<C extends ExecutionContext>(context: C, credential: DeciderCredential | undefined): C {
  if (credential === undefined) return context;
  return { ...context, [APPROVAL_DECIDER_CREDENTIAL]: credential } as C;
}

/**
 * The credential to name beside the decider, as the door marked the decision
 * context, or `undefined` when there is none to name:
 *
 *  - the context carries no mark, or a value that is not a credential;
 *  - the decider acts through an OAuth-delegated agent (`onBehalfOf`), or is
 *    an AI service account (`principalKind: 'agent'`) — neither is a
 *    person's decision, whatever admitted it (ADR-0165 D6, point 23).
 */
export function deciderCredentialOf(context: ExecutionContext | undefined): DeciderCredential | undefined {
  if (!context || typeof context !== 'object') return undefined;
  const credential = (context as Record<symbol, unknown>)[APPROVAL_DECIDER_CREDENTIAL];
  if (!CREDENTIALS.has(credential)) return undefined;
  const caller = context as { onBehalfOf?: unknown; principalKind?: unknown };
  if (caller.onBehalfOf !== undefined && caller.onBehalfOf !== null) return undefined;
  if (caller.principalKind === 'agent') return undefined;
  return credential as DeciderCredential;
}

/**
 * A credential read back from a stranded continuation's journal (JSON, so no
 * symbol survives it): the value when it is one of the three, else
 * `undefined`, and the replay keeps the chain.
 */
export function deciderCredentialOfJournal(value: unknown): DeciderCredential | undefined {
  return CREDENTIALS.has(value) ? (value as DeciderCredential) : undefined;
}
