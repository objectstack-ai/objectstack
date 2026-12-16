// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * delete-caller-gate — who may delete over the MCP delete tools at all.
 *
 * [ADR-0151 D3 rule 3, as the maintainer extended it to `delete_record` and
 * `delete_records`] An AI service account acting for itself (`principalKind:
 * 'agent'`, no `onBehalfOf`) never confirms an action for itself, and a delete
 * over MCP is confirmed the way an action is: so both delete tools refuse such
 * an account whatever the call sends, `confirm: true` included. No person
 * stands behind that call, so no person can approve the delete it asks for; a
 * person deletes instead.
 *
 * The gate judges the principal the HOST admitted the caller as, read through
 * the bridge ({@link McpDataBridge.callerPrincipal}), never anything a client
 * sent. It runs before the tools' confirmation gate and before anything is
 * read or deleted.
 *
 * Unchanged by it: a person; an agent acting for a person (`onBehalfOf`
 * present), which keeps the confirmation gate as before; the system context;
 * and REST `DELETE /api/v1/data/...`, which is outside both gates.
 *
 * A bridge that cannot say who the call runs as fails CLOSED for the delete
 * tools: no `callerPrincipal` member, or an `undefined` answer, refuses the
 * call `501 NOT_IMPLEMENTED` with nothing read or deleted. A throw from the
 * member is the bridge's own refusal (a revoked key) and is left to throw.
 */

import { StandardErrorCode } from '@objectstack/spec/api';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { McpToolCallPrincipal } from './types.js';
import type { McpDataBridge, ThrownRefusalEnvelope } from './mcp-http-tools.js';

/**
 * The two members of a call's principal the delete tools judge
 * ({@link McpDataBridge.callerPrincipal}): the kind, and the person a delegated
 * agent acts for. The spelling the tool-call interceptor's principal uses.
 */
export type McpCallerPrincipal = Pick<McpToolCallPrincipal, 'principalKind' | 'onBehalfOf'>;

/**
 * The rule {@link judgeDeleteCaller} holds, in the words both delete tools'
 * descriptions and the served skill (`skill-md.ts`) carry, so the three
 * cannot disagree.
 */
export const DELETE_AI_SERVICE_ACCOUNT_REFUSED =
  'An AI service account acting for itself, for no person, cannot delete with this tool: its call is refused '
  + '(ACTION_CONFIRMATION_REQUIRED, reason service_account) whatever it sends, confirm: true included, and a person '
  + 'deletes instead.';

/**
 * Project an `ExecutionContext` the host admitted onto {@link McpCallerPrincipal}:
 * its `principalKind`, and the `onBehalfOf` delegator's id and kind when it
 * names one. Copies only those members, so the answer aliases nothing of the
 * host's context. `undefined` for no context, which the delete tools refuse.
 */
export function callerPrincipalOf(
  ec: Partial<Pick<ExecutionContext, 'principalKind' | 'onBehalfOf'>> | null | undefined,
): McpCallerPrincipal | undefined {
  if (!ec) return undefined;
  const behalf = ec.onBehalfOf;
  return {
    ...(ec.principalKind !== undefined ? { principalKind: ec.principalKind } : {}),
    ...(behalf && typeof behalf.userId === 'string'
      ? {
          onBehalfOf: {
            userId: behalf.userId,
            ...(behalf.principalKind !== undefined ? { principalKind: behalf.principalKind } : {}),
          },
        }
      : {}),
  };
}

/**
 * Is this principal an AI service account acting for itself: an agent
 * principal with no `onBehalfOf`. A person, an agent a person delegated and the
 * system context are not. The runtime's `isAiServiceAccountCaller` reads the
 * same two members for `run_action`; that package and this one do not depend
 * on each other, so the predicate is spelled here too, and both delete tools'
 * tests drive it with the principals that one is pinned against.
 */
export function isAiServiceAccountPrincipal(principal: McpCallerPrincipal): boolean {
  return principal.principalKind === 'agent' && !principal.onBehalfOf;
}

/** What {@link judgeDeleteCaller} decides about one delete call. */
export type DeleteCallerVerdict =
  /** Anyone but an AI service account acting for itself: on to the confirmation gate. */
  | { kind: 'proceed' }
  /** An AI service account acting for itself: refused, with this sentence, whatever the call sent. */
  | { kind: 'service_account'; message: string }
  /** The bridge cannot say who the call runs as: refused, failing closed. */
  | { kind: 'unknown'; refusal: ThrownRefusalEnvelope & { status: number } };

/**
 * Judge one call to a delete tool by who it runs as. `subject` names what a
 * person deletes instead (`this record`, `these records`).
 */
export async function judgeDeleteCaller(
  bridge: Pick<McpDataBridge, 'callerPrincipal'>,
  toolName: string,
  objectName: string,
  subject: string,
): Promise<DeleteCallerVerdict> {
  const principal = typeof bridge.callerPrincipal === 'function' ? await bridge.callerPrincipal() : undefined;
  if (principal === undefined || principal === null) {
    return {
      kind: 'unknown',
      refusal: {
        code: StandardErrorCode.enum.NOT_IMPLEMENTED,
        message:
          `${toolName} on '${objectName}' cannot run on this server: it does not say who the call runs as, which `
          + 'a delete over MCP needs to know — nothing was read or deleted. Delete in the app instead.',
        status: 501,
      },
    };
  }
  if (!isAiServiceAccountPrincipal(principal)) return { kind: 'proceed' };
  return {
    kind: 'service_account',
    message:
      `${toolName} on '${objectName}' is refused for an AI service account — nothing was deleted. An AI service `
      + `account does not confirm a delete for itself, whatever the call sends: a person deletes ${subject}.`,
  };
}
