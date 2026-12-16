// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A SCIM Users write that leaves an already-inactive person inactive re-runs
 * the deactivation clean-up, an identical repeated `PATCH active:false`
 * included.
 *
 * ## Why the host does it
 *
 * The clean-up is the inactive arm of the directory's lifecycle callback
 * (`AuthManager#reconcileScimUserLifecycle`): the ban, the end of sessions
 * opened as the user, the API key revocation, the suspension of the AI service
 * accounts the person is accountable for, the end of the person's
 * registrations and the removal of their local password. Each step after the
 * ban is best-effort, so one that does not finish never fails the
 * deprovision; it is reported once at `error`, and the next SCIM write that
 * leaves the user inactive runs it again.
 *
 * `@better-auth/scim` calls that callback on every user create, replace and
 * delete, and on a PATCH that changes the stored resource. A PATCH that
 * changes nothing (the identity provider sending the same `active: false`
 * again) is answered 200 without it. So the very write an identity provider
 * re-sends to retry a deactivation was the one write that did not retry the
 * clean-up. No vendor patch carries this (the standing ruling forbids more
 * of them): the host's SCIM request arm (`auth-manager-request-routing.ts`)
 * sees every SCIM answer, and the callback marks the request's scope when it
 * runs ({@link noteScimUserLifecycleReconciled}). A Users PATCH or PUT on one
 * resource that the vendor served without running the callback is judged
 * here, after the answer, inside the same request scope.
 *
 * ## What is judged
 *
 * The person is inactive when no source that still takes part in their
 * lifecycle is active, which is the vendor's own aggregate: every `scimUser`
 * row linked to the person, minus the rows of a connection whose binding is
 * no longer `active` (decommissioned). Read through the better-auth adapter
 * with the vendor's model names, the reads the vendor's own reconcile makes.
 * An active person is left alone: an unchanged write on an active person
 * does nothing extra.
 *
 * ## Failure posture
 *
 * The answer the identity provider already has is never changed. The
 * clean-up runs in one adapter transaction, which in a SCIM request scope is
 * a real engine transaction (`objectql-adapter.ts`), so a step that throws
 * (a refused re-ban of the last administrator) rolls back with it. A run
 * that throws, or a read that fails before it, is reported once at `error`
 * with what it costs; the steps' own incomplete notices still speak for the
 * steps that degrade without throwing. The next such write retries it.
 */

import type { SCIMIdentityState, SCIMTransactionContext } from '@better-auth/scim';
import { scimRequestScope } from './scim-connection-service.js';

/** The SCIM protocol path of one User resource, as better-auth routes it. */
const SCIM_USER_RESOURCE_PATH = /^\/scim\/v2\/Users\/([^/]+)$/;

/** The write methods on one User resource that the vendor may serve without the lifecycle callback. */
const RESOURCE_WRITE_METHODS = new Set(['PATCH', 'PUT']);

/**
 * Mark the current SCIM request's scope: the vendor ran the directory's
 * lifecycle callback for it. A no-op outside a SCIM request scope.
 */
export function noteScimUserLifecycleReconciled(): void {
  const scope = scimRequestScope.getStore();
  if (scope?.scim === true) scope.userLifecycleReconciled = true;
}

/**
 * The SCIM User resource id of a served write that the vendor answered
 * without running the lifecycle callback, or `undefined` when the request is
 * anything else: not a PATCH or PUT on one User resource, refused (an answer
 * of 300 or more), never verified as a connection, or one whose callback ran.
 */
export function unreconciledScimUserWrite(
  method: string,
  endpointPath: string | undefined,
  status: number,
  scope: { connectionId?: string; userLifecycleReconciled?: true },
): { scimUserId: string; connectionId: string } | undefined {
  if (!RESOURCE_WRITE_METHODS.has(method.toUpperCase())) return undefined;
  if (status < 200 || status >= 300) return undefined;
  if (scope.userLifecycleReconciled === true || scope.connectionId === undefined) return undefined;
  const match = endpointPath === undefined ? null : SCIM_USER_RESOURCE_PATH.exec(endpointPath);
  if (!match) return undefined;
  let scimUserId: string;
  try {
    scimUserId = decodeURIComponent(match[1]!);
  } catch {
    return undefined;
  }
  return scimUserId.length > 0 ? { scimUserId, connectionId: scope.connectionId } : undefined;
}

/** The slice of the better-auth adapter the judgement reads and the clean-up runs in. */
export interface UnchangedWriteAdapter {
  findOne<T>(query: { model: string; where: { field: string; value: unknown; operator?: string }[] }): Promise<T | null>;
  findMany<T>(query: {
    model: string;
    where: { field: string; value: unknown; operator?: string }[];
    limit?: number;
  }): Promise<T[]>;
  transaction<R>(callback: (trx: SCIMTransactionContext['database']) => Promise<R>): Promise<R>;
}

interface ScimUserRow {
  id: string;
  userId: string;
  connectionId: string;
  provisioningDomainId: string;
  active: boolean;
}

export interface UnchangedWriteCleanupDeps {
  /**
   * The better-auth adapter the judgement reads and the clean-up runs in, and
   * the vendor's own session revocation, which follows every inactive
   * reconcile (`internalAdapter.deleteUserSessions`).
   */
  getContext: () => Promise<{ adapter: UnchangedWriteAdapter; deleteUserSessions: (userId: string) => Promise<unknown> }>;
  /** The directory's lifecycle callback (`AuthManager#reconcileScimUserLifecycle`). */
  reconcile: (state: SCIMIdentityState, context: SCIMTransactionContext) => Promise<void>;
  logger?: { error?: (msg: string, meta?: unknown) => void; warn: (msg: string, meta?: unknown) => void };
}

/** What one judgement did. */
export type UnchangedWriteCleanupOutcome =
  /** The resource is gone, or its person has an active source: nothing ran. */
  | 'active-or-absent'
  /** The person is inactive: the clean-up ran to its end. */
  | 'reran'
  /** A read or the clean-up threw: reported once at `error`. */
  | 'failed';

const SCIM_UNBOUNDED_ROW_LIMIT = 2_147_483_647;
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Judge the person behind `scimUserId` on `connectionId` and, when no source
 * that takes part in their lifecycle is active, re-run the deactivation
 * clean-up. Never throws.
 */
export async function rerunCleanupAfterUnchangedScimWrite(
  deps: UnchangedWriteCleanupDeps,
  target: { scimUserId: string; connectionId: string },
): Promise<UnchangedWriteCleanupOutcome> {
  let userId: string | undefined;
  try {
    const { adapter, deleteUserSessions } = await deps.getContext();
    const source = await adapter.findOne<ScimUserRow>({
      model: 'scimUser',
      where: [
        { field: 'id', value: target.scimUserId },
        { field: 'connectionId', value: target.connectionId },
      ],
    });
    if (!source || source.active === true) return 'active-or-absent';
    userId = source.userId;
    const sources = await adapter.findMany<ScimUserRow>({
      model: 'scimUser',
      where: [{ field: 'userId', value: userId }],
      limit: SCIM_UNBOUNDED_ROW_LIMIT,
    });
    const connectionIds = [...new Set(sources.map((s) => s.connectionId))];
    const bindings = connectionIds.length === 0
      ? []
      : await adapter.findMany<{ connectionId: string; decommissionStatus?: string }>({
          model: 'scimConnectionBinding',
          where: [{ field: 'connectionId', value: connectionIds, operator: 'in' }],
          limit: connectionIds.length,
        });
    const decommissioned = new Set(
      bindings.filter((b) => b.decommissionStatus !== 'active').map((b) => b.connectionId),
    );
    const participating = sources.filter((s) => !decommissioned.has(s.connectionId));
    if (participating.some((s) => s.active === true)) return 'active-or-absent';

    const state: SCIMIdentityState = {
      userId,
      active: false,
      sources: participating
        .map((s) => ({
          id: s.id,
          connectionId: s.connectionId,
          provisioningDomainId: s.provisioningDomainId,
          active: s.active === true,
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    };
    const person = userId;
    await adapter.transaction((trx) => deps.reconcile(state, { database: trx }));
    await deleteUserSessions(person);
    return 'reran';
  } catch (e) {
    reportFailed(deps.logger, target, userId, e);
    return 'failed';
  }
}

/** The one `error` line for a repeated inactive write whose clean-up did not run to its end. */
export function unchangedWriteCleanupFailedMessage(
  target: { scimUserId: string; connectionId: string },
  userId: string | undefined,
  error: unknown,
): string {
  const who = userId !== undefined ? `user '${userId}'` : `SCIM User '${target.scimUserId}'`;
  return `[auth] the deactivation clean-up for ${who} did NOT run on a SCIM write that left them inactive `
    + `(connection '${target.connectionId}'): the write was answered as served and the user stays disabled, but `
    + 'whatever an earlier deactivation left unfinished (API keys, AI service accounts, OAuth applications, SCIM '
    + 'credentials, the local password) is still unfinished. Remedy: restore read and write access to the identity '
    + `objects for the system context; the next SCIM write that leaves the user inactive retries it. Cause: ${errorText(error)}`;
}

function reportFailed(
  logger: UnchangedWriteCleanupDeps['logger'],
  target: { scimUserId: string; connectionId: string },
  userId: string | undefined,
  error: unknown,
): void {
  const message = unchangedWriteCleanupFailedMessage(target, userId, error);
  const meta = { object: 'sys_user', scimUserId: target.scimUserId, connectionId: target.connectionId };
  if (typeof logger?.error === 'function') logger.error(message, meta);
  else if (logger) logger.warn(message, meta);
  else console.error(message, meta);
}
