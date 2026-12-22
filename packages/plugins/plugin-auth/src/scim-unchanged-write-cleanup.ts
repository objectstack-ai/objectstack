// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A SCIM Users write that leaves an already-inactive person inactive re-runs
 * the deactivation clean-up, an identical repeated `PATCH active:false`
 * included.
 *
 * ## The rule
 *
 * The clean-up is the inactive arm of the directory's lifecycle callback
 * (`AuthManager#reconcileScimUserLifecycle`): the ban, the end of sessions
 * opened as the user, the API key revocation, the deletion of the person's
 * calendar links, the suspension of the AI service accounts the person is
 * accountable for, the end of the person's registrations and the removal of their local password. Each step after the
 * ban is best-effort, so one that does not finish never fails the
 * deprovision; it is reported once at `error`, and the next SCIM Users write
 * that leaves the person inactive runs it again, whatever that write changes,
 * nothing included.
 *
 * ## Where it is held
 *
 * In the host, never in the vendor package (the standing ruling forbids more
 * patches to it). The callback marks the request's scope when it runs
 * ({@link noteScimUserLifecycleReconciled}); the host's SCIM request arm
 * (`auth-manager-request-routing.ts`) sees every SCIM answer, and a Users
 * PATCH or PUT on one resource that was served without the mark is judged
 * here, after the answer, inside the same request scope.
 *
 * ## What is judged
 *
 * The person is inactive when no source that still takes part in their
 * lifecycle is active, which is the vendor's own aggregate: every `scimUser`
 * row linked to the person, minus the rows of a connection whose binding is
 * no longer `active` (decommissioned). Read through the better-auth adapter
 * with the vendor's model names, the reads the vendor's own reconcile makes,
 * on the same transaction that then runs the clean-up. An active person is
 * left alone: a write on a person with an active source does nothing extra.
 *
 * ## Failure posture
 *
 * The answer the identity provider already has is never changed. The
 * judgement and the clean-up run in one adapter transaction, which in a SCIM request scope is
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
    // The person is judged on the transaction that runs the clean-up, so the
    // reads and the writes are one unit of work: what is cleaned up is the
    // state this transaction read.
    const person = await adapter.transaction(async (trx) => {
      const state = await inactivePersonState(trx as unknown as UnchangedWriteReader, target);
      if (state === undefined) return undefined;
      userId = state.userId;
      await deps.reconcile(state, { database: trx });
      return state.userId;
    });
    if (person === undefined) return 'active-or-absent';
    await deleteUserSessions(person);
    return 'reran';
  } catch (e) {
    reportFailed(deps.logger, target, userId, e);
    return 'failed';
  }
}

/** The reads that judge the person, on the clean-up's own transaction. */
export type UnchangedWriteReader = Pick<UnchangedWriteAdapter, 'findOne' | 'findMany'>;

/**
 * The lifecycle state of the person behind `scimUserId` on `connectionId`
 * when no source that takes part in their lifecycle is active, or `undefined`
 * when the resource is gone or the person has an active source.
 */
export async function inactivePersonState(
  reader: UnchangedWriteReader,
  target: { scimUserId: string; connectionId: string },
): Promise<SCIMIdentityState | undefined> {
  const source = await reader.findOne<ScimUserRow>({
    model: 'scimUser',
    where: [
      { field: 'id', value: target.scimUserId },
      { field: 'connectionId', value: target.connectionId },
    ],
  });
  if (!source || source.active === true) return undefined;
  const sources = await reader.findMany<ScimUserRow>({
    model: 'scimUser',
    where: [{ field: 'userId', value: source.userId }],
    limit: SCIM_UNBOUNDED_ROW_LIMIT,
  });
  const connectionIds = [...new Set(sources.map((s) => s.connectionId))];
  const bindings = connectionIds.length === 0
    ? []
    : await reader.findMany<{ connectionId: string; decommissionStatus?: string }>({
        model: 'scimConnectionBinding',
        where: [{ field: 'connectionId', value: connectionIds, operator: 'in' }],
        limit: connectionIds.length,
      });
  const decommissioned = new Set(
    bindings.filter((b) => b.decommissionStatus !== 'active').map((b) => b.connectionId),
  );
  const participating = sources.filter((s) => !decommissioned.has(s.connectionId));
  if (participating.some((s) => s.active === true)) return undefined;
  return {
    userId: source.userId,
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
