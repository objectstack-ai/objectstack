// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which identity provider a session was signed in through.
 *
 * Deleting an SSO provider ends the sessions a sign-in through it opened, and
 * removes its projected grants (`sso-provider-lifecycle.ts`, "Deleting a
 * provider"): the live sessions those sign-ins opened are revoked with it. A session
 * row does not say how it was obtained, so each session an SSO sign-in mints
 * records its provider in `sys_session.sso_provider_id`
 * ({@link SESSION_SSO_PROVIDER_FIELD}), and the delete revokes the live rows
 * that name the deleted provider. A session obtained any other way (a
 * password, another provider, an impersonation) names no provider, or
 * another one, and is left as it is.
 *
 * ## Where the provider is known
 *
 * `@better-auth/sso` (1.7.12) hands every sign-in it authenticates to
 * better-auth's `handleOAuthUserInfo` with `source: { method: 'sso-oidc' |
 * 'sso-saml', sso: { providerId } }`, for every callback door (the OIDC
 * per-provider and shared callbacks, the SAML ACS, SP- or IdP-initiated), and
 * better-auth passes that source to the `validateUserInfo` seam on each of its
 * actions (`create-user`, `link-account`, `sign-in`). That seam may still
 * refuse the sign-in and runs before the session exists, so it only STAGES the
 * provider, scoped to the request ({@link stageSsoSignInProvider}). The
 * session the sign-in mints is then written, and `session.create.after`
 * SETTLES it on that row ({@link settleSsoSignInProvider}). A refused sign-in
 * mints no session, and the staged provider dies with its request. This is
 * the stage-and-settle shape `idp-locale-claim.ts` uses for the same seam.
 *
 * ## The marker: a session that records how it was signed in
 *
 * A session row with no provider does not by itself say it was not an SSO
 * sign-in: an earlier version wrote none on any session, and an earlier
 * version's node still does during a rolling upgrade. So every session this
 * version opens also carries `sys_session.sso_provider_recorded`
 * ({@link SESSION_PROVIDER_RECORDED_FIELD}), set in the same insert by the
 * session `create.before` hook ({@link markSessionSignInRecording}): `true`
 * for a sign-in that is not SSO (its provider is none), `false` for an SSO
 * sign-in until {@link settleSsoSignInProvider} writes its provider and the
 * marker together. A session with neither the marker nor a provider is one
 * nothing vouches for; on a deployment that uses single sign-on it is ended at
 * every boot and at a provider delete (`sso-sign-in-renewal.ts`).
 *
 * An SSO sign-in whose source names no provider id is staged all the same,
 * as {@link SSO_UNKNOWN_PROVIDER}: it is never marked as a sign-in that is not
 * SSO. Its session keeps neither the marker nor a provider, so a provider
 * delete or the next boot ends it.
 *
 * ## Sessions derived from a session
 *
 * A session minted from another one records what its parent records, in the
 * same insert ({@link derivedSessionSignInRecording}): the impersonation
 * session and the administrator's rotated session on the bearer lane
 * inherit the administrator's session that asked, and a device's session
 * inherits the session that approved its code (carried on the code's row,
 * {@link recordDeviceApprovalSignIn}). So deleting the parent's provider ends
 * them too.
 *
 * ## A sign-in settled while its provider is deleted
 *
 * The delete ends the live sessions that name the provider when it runs. A
 * sign-in through the provider that is stamped after that read would keep its
 * session, so the settle step reads the provider again after the stamp and
 * ends the session when the provider is gone
 * ({@link settleSsoSignInProvider}). A derived session that inherited a
 * provider is checked the same way once it exists: a device code approved
 * before the delete and collected after it, or an impersonation minted while
 * the delete runs, gets no live session naming a deleted provider.
 *
 * ## When the record cannot be written
 *
 * The sign-in is not failed: the IdP has authenticated the user, and the
 * session works until then as any other. It is said at `error`, once per
 * sign-in. The session keeps no marker, so on this deployment, which uses
 * single sign-on, it is ended at the next boot or provider delete and its
 * owner signs in once more.
 */

import type { IDataEngine } from '@objectstack/core';
import { withSystemContext } from './objectql-adapter.js';

const SESSION_OBJECT = 'sys_session';
const SSO_PROVIDER_OBJECT = 'sys_sso_provider';

/** The `sys_session` column naming the SSO provider a session was signed in through. */
export const SESSION_SSO_PROVIDER_FIELD = 'sso_provider_id';

/** The `sys_session` column that says the session records how it was signed in (module doc, "The marker"). */
export const SESSION_PROVIDER_RECORDED_FIELD = 'sso_provider_recorded';

/** The better-auth session key of {@link SESSION_PROVIDER_RECORDED_FIELD} (`AUTH_SESSION_CONFIG.additionalFields`). */
export const SESSION_PROVIDER_RECORDED_KEY = 'ssoProviderRecorded';

/** The better-auth session key of {@link SESSION_SSO_PROVIDER_FIELD} (`AUTH_SESSION_CONFIG.additionalFields`). */
export const SESSION_SSO_PROVIDER_KEY = 'ssoProviderId';

/** The `validateUserInfo` source methods of an `@better-auth/sso` sign-in. */
const SSO_SIGN_IN_METHODS = new Set(['sso-oidc', 'sso-saml']);

/**
 * What an SSO sign-in whose source names no provider id is staged as: an SSO
 * sign-in, provider unknown. It is never marked as a sign-in that is not SSO:
 * the session it mints keeps neither the marker nor a provider, so on a
 * deployment that uses single sign-on any provider delete and every boot end
 * it (`sso-sign-in-renewal.ts`).
 */
export const SSO_UNKNOWN_PROVIDER = 'SSO, unknown provider';

/**
 * The provider an SSO sign-in's `validateUserInfo` source names, or
 * `undefined` when the source is not an SSO sign-in or names none.
 */
export function ssoSignInProviderOf(source: unknown): string | undefined {
  const s = source as { method?: unknown; sso?: { providerId?: unknown } | null } | null | undefined;
  if (typeof s?.method !== 'string' || !SSO_SIGN_IN_METHODS.has(s.method)) return undefined;
  const providerId = s.sso?.providerId;
  return typeof providerId === 'string' && providerId.length > 0 ? providerId : undefined;
}

/**
 * What an SSO sign-in's `validateUserInfo` source stages: its provider, or
 * {@link SSO_UNKNOWN_PROVIDER} when the source is an SSO sign-in that names no
 * provider id; `undefined` when it is not an SSO sign-in.
 */
export function ssoSignInStageOf(source: unknown): string | undefined {
  const s = source as { method?: unknown } | null | undefined;
  if (typeof s?.method !== 'string' || !SSO_SIGN_IN_METHODS.has(s.method)) return undefined;
  return ssoSignInProviderOf(source) ?? SSO_UNKNOWN_PROVIDER;
}

/** Scoped to the request: an entry dies with the endpoint context that staged it. */
const staged = new WeakMap<object, string>();

/** The `validateUserInfo` half: stage the provider of an SSO sign-in. Never throws, never refuses. */
export function stageSsoSignInProvider(data: unknown, ctx: unknown): void {
  if (!ctx || typeof ctx !== 'object') return;
  const providerId = ssoSignInStageOf((data as { source?: unknown } | null | undefined)?.source);
  if (providerId) staged.set(ctx, providerId);
}

/** How a session records the way it was signed in, as the session's better-auth keys. */
export interface SessionSignInRecording {
  [SESSION_PROVIDER_RECORDED_KEY]: boolean;
  [SESSION_SSO_PROVIDER_KEY]?: string;
}

/**
 * The session `create.before` half of the marker: `session` with
 * {@link SESSION_PROVIDER_RECORDED_KEY} set, `true` unless the request staged
 * an SSO sign-in (its provider, which {@link settleSsoSignInProvider} writes
 * with the marker once the row exists, or {@link SSO_UNKNOWN_PROVIDER}). A
 * session derived from another one carries the recording it inherits
 * (`inherited`, {@link derivedSessionSignInRecording}) instead. Pure.
 */
export function markSessionSignInRecording<T extends object>(
  session: T,
  ctx: unknown,
  inherited?: SessionSignInRecording,
): T & SessionSignInRecording {
  const ssoPending = !!ctx && typeof ctx === 'object' && staged.has(ctx);
  if (inherited && !ssoPending) return { ...session, ...inherited };
  return { ...session, [SESSION_PROVIDER_RECORDED_KEY]: !ssoPending };
}

// ── Sessions derived from another session ─────────────────────────────────

/** better-auth's admin plugin: the door that mints an impersonation session, and on the bearer lane the admin's rotated one. */
export const DERIVED_SESSION_IMPERSONATE_PATH = '/admin/impersonate-user';
/** better-auth's device-authorization plugin: the door that mints the device's session. */
export const DEVICE_TOKEN_PATH = '/device/token';
/** better-auth's device-authorization plugin: the door the signed-in user approves a device code at. */
export const DEVICE_APPROVE_PATH = '/device/approve';

/** The `sys_device_code` columns that carry the approving session's sign-in recording to the device's session. */
export const DEVICE_CODE_SSO_PROVIDER_FIELD = 'sso_provider_id';
export const DEVICE_CODE_PROVIDER_RECORDED_FIELD = 'sso_provider_recorded';

/** Where the `/device/token` before-hook leaves the approval's recording for the session it mints, on `ctx.context`. */
export const DEVICE_GRANT_RECORDING_STASH = '__osDeviceGrantSignInRecording';

const DEVICE_CODE_OBJECT = 'sys_device_code';

/** A recording that vouches for nothing: on a deployment that uses single sign-on, a provider delete and every boot end it. */
const UNVOUCHED: SessionSignInRecording = { [SESSION_PROVIDER_RECORDED_KEY]: false };

/**
 * The recording a row stores (a session's, or a device code's carried
 * one): its provider and the marker; a row with neither the marker nor a
 * provider vouches for nothing ({@link UNVOUCHED}).
 */
function recordingOfRow(row: Record<string, unknown> | null | undefined, providerField: string, markerField: string): SessionSignInRecording {
  const providerId = row?.[providerField];
  if (typeof providerId === 'string' && providerId) {
    return { [SESSION_PROVIDER_RECORDED_KEY]: true, [SESSION_SSO_PROVIDER_KEY]: providerId };
  }
  return row?.[markerField] === true || row?.[markerField] === 1 ? { [SESSION_PROVIDER_RECORDED_KEY]: true } : UNVOUCHED;
}

/**
 * How session `sessionId` records the way it was signed in, read as the
 * system: a session derived from it inherits this. A session that cannot be
 * read, or records nothing, vouches for nothing. Never throws.
 */
export async function sessionSignInRecording(
  engine: IDataEngine | null | undefined,
  sessionId: unknown,
): Promise<SessionSignInRecording> {
  if (!engine || typeof sessionId !== 'string' || !sessionId) return UNVOUCHED;
  try {
    const rows = await withSystemContext(engine).find(SESSION_OBJECT, {
      where: { id: sessionId },
      fields: ['id', SESSION_SSO_PROVIDER_FIELD, SESSION_PROVIDER_RECORDED_FIELD],
      limit: 1,
    } as never);
    const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
    return recordingOfRow(row, SESSION_SSO_PROVIDER_FIELD, SESSION_PROVIDER_RECORDED_FIELD);
  } catch {
    return UNVOUCHED;
  }
}

/**
 * The recording a session minted from another one inherits at mint, in the
 * same insert, or `undefined` for a session that is not derived:
 *
 *   - `/admin/impersonate-user` mints the impersonation session and, on the
 *     bearer lane, the administrator's rotated session
 *     (`impersonation-bearer-rotation.ts`): both inherit the administrator's
 *     session that asked (`ctx.context.session`);
 *   - `/device/token` mints the device's session: it inherits the session
 *     that approved the device code, carried on the code's row
 *     ({@link recordDeviceApprovalSignIn}) and read by the door's
 *     before-hook ({@link stageDeviceGrantSignIn}).
 *
 * A parent that records nothing, or cannot be read, hands down nothing it
 * can vouch for. Never throws.
 */
export async function derivedSessionSignInRecording(
  ctx: unknown,
  engine: IDataEngine | null | undefined,
): Promise<SessionSignInRecording | undefined> {
  const c = ctx as { path?: unknown; context?: Record<string, any> } | null | undefined;
  if (c?.path === DERIVED_SESSION_IMPERSONATE_PATH) {
    return sessionSignInRecording(engine, c.context?.session?.session?.id);
  }
  if (c?.path === DEVICE_TOKEN_PATH) {
    const carried = c.context?.[DEVICE_GRANT_RECORDING_STASH] as SessionSignInRecording | undefined;
    return carried ?? UNVOUCHED;
  }
  return undefined;
}

/**
 * The `/device/approve` after-hook half: once the vendor answered the approval
 * `success`, carry the approving session's recording onto the device code it
 * approved (`sys_device_code.sso_provider_id` / `sso_provider_recorded`), so
 * the device's session inherits it. The code is found as the vendor found it:
 * by its user code as typed or in the vendor's normalized form, approved by
 * the approving user. Answers whether a row was written; never throws. A code
 * that carries nothing mints a session that vouches for nothing.
 */
export async function recordDeviceApprovalSignIn(ctx: any, engine: IDataEngine | null | undefined): Promise<boolean> {
  if (ctx?.path !== DEVICE_APPROVE_PATH || !engine) return false;
  const returned = ctx?.context?.returned;
  if (!returned || typeof returned !== 'object' || (returned as { success?: unknown }).success !== true) return false;
  const session = ctx?.context?.session?.session;
  const userId = session?.userId;
  const userCode = ctx?.body?.userCode;
  if (typeof userId !== 'string' || !userId || typeof userCode !== 'string' || !userCode) return false;
  const recording = await sessionSignInRecording(engine, session?.id);
  const codes = [...new Set([userCode, userCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()])];
  try {
    await withSystemContext(engine).update(
      DEVICE_CODE_OBJECT,
      {
        [DEVICE_CODE_SSO_PROVIDER_FIELD]: recording[SESSION_SSO_PROVIDER_KEY] ?? null,
        [DEVICE_CODE_PROVIDER_RECORDED_FIELD]: recording[SESSION_PROVIDER_RECORDED_KEY],
      },
      { where: { user_code: { $in: codes }, user_id: userId, status: 'approved' }, multi: true, context: { isSystem: true } },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * The `/device/token` before-hook half: read the recording the approval
 * carried onto the device code ({@link recordDeviceApprovalSignIn}) before the
 * vendor consumes the row, and leave it on `ctx.context` for the session the
 * door mints ({@link derivedSessionSignInRecording}). Never throws.
 */
export async function stageDeviceGrantSignIn(ctx: any, engine: IDataEngine | null | undefined): Promise<void> {
  if (ctx?.path !== DEVICE_TOKEN_PATH || !ctx?.context) return;
  const deviceCode = ctx?.body?.device_code;
  let recording: SessionSignInRecording = UNVOUCHED;
  if (engine && typeof deviceCode === 'string' && deviceCode) {
    try {
      const rows = await withSystemContext(engine).find(DEVICE_CODE_OBJECT, {
        where: { device_code: deviceCode },
        fields: ['id', DEVICE_CODE_SSO_PROVIDER_FIELD, DEVICE_CODE_PROVIDER_RECORDED_FIELD],
        limit: 1,
      } as never);
      const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
      recording = recordingOfRow(row, DEVICE_CODE_SSO_PROVIDER_FIELD, DEVICE_CODE_PROVIDER_RECORDED_FIELD);
    } catch {
      recording = UNVOUCHED;
    }
  }
  ctx.context[DEVICE_GRANT_RECORDING_STASH] = recording;
}

/**
 * The `session.create.after` half: record on the session just minted the
 * provider its request staged. Nothing staged (not an SSO sign-in), no
 * session id or no engine: nothing is written. Never throws.
 */
export async function settleSsoSignInProvider(
  session: unknown,
  ctx: unknown,
  engine: IDataEngine | null | undefined,
  logError: (message: string) => void,
): Promise<void> {
  if (!ctx || typeof ctx !== 'object') return;
  const providerId = staged.get(ctx);
  if (!providerId) {
    await recheckDerivedSession(session, ctx, engine, logError);
    return;
  }
  staged.delete(ctx);
  const sessionId = (session as { id?: unknown } | null | undefined)?.id;
  if (typeof sessionId !== 'string' || !sessionId) return;
  if (providerId === SSO_UNKNOWN_PROVIDER) {
    logError(
      `[auth] An SSO sign-in SUCCEEDED, but its provider could not be read from the sign-in, so session ${sessionId} `
        + 'records no provider and no marker: on this deployment the next SSO provider delete or boot ends it, and its '
        + 'owner signs in once more.',
    );
    return;
  }
  try {
    if (!engine) throw new Error('no data engine to write the session through');
    await withSystemContext(engine).update(
      SESSION_OBJECT,
      { id: sessionId, [SESSION_SSO_PROVIDER_FIELD]: providerId, [SESSION_PROVIDER_RECORDED_FIELD]: true },
      { context: { isSystem: true } },
    );
  } catch (error) {
    logError(
      `[auth] SSO sign-in through provider '${providerId}' SUCCEEDED, but recording on session ${sessionId} that it was `
        + 'signed in through that provider FAILED: the session records no provider, so the next boot or SSO provider '
        + 'delete ends it and its owner signs in once more. Remedy: fix the cause; an administrator can revoke the session '
        + `now (POST /api/v1/auth/sys-session/revoke). Cause: ${(error as Error)?.message ?? String(error)}`,
    );
    return;
  }
  await endSessionOfDeletedProvider(engine, sessionId, providerId, ctx, logError);
}

/**
 * The re-check for a session derived from another one
 * ({@link derivedSessionSignInRecording}): it inherited its parent's provider
 * at mint, and that provider may have been deleted since the parent was
 * stamped (a device code approved before the delete and collected after it,
 * an impersonation minted while the delete runs). So once the derived
 * session exists, the provider it records is checked as a settled SSO
 * sign-in's is ({@link endSessionOfDeletedProvider}). A session that records
 * no provider, or is not derived, is left. Never throws.
 */
async function recheckDerivedSession(
  session: unknown,
  ctx: unknown,
  engine: IDataEngine | null | undefined,
  logError: (message: string) => void,
): Promise<void> {
  const path = (ctx as { path?: unknown } | null | undefined)?.path;
  if (path !== DERIVED_SESSION_IMPERSONATE_PATH && path !== DEVICE_TOKEN_PATH) return;
  const sessionId = (session as { id?: unknown } | null | undefined)?.id;
  if (typeof sessionId !== 'string' || !sessionId) return;
  const providerId = (await sessionSignInRecording(engine, sessionId))[SESSION_SSO_PROVIDER_KEY];
  if (typeof providerId !== 'string' || !providerId) return;
  await endSessionOfDeletedProvider(engine, sessionId, providerId, ctx, logError);
}

/** The `revoke_reason` of a session whose provider was deleted (`sso-provider-lifecycle.ts`). */
const PROVIDER_DELETED_REASON = 'sso_provider_deleted';

/** The provider ids `@better-auth/sso` serves from its own options (`defaultSSO`), which no `sys_sso_provider` row holds. */
function configuredProviderIds(ctx: unknown): Set<string> {
  const plugins = (ctx as { context?: { options?: { plugins?: unknown } } } | null | undefined)?.context?.options?.plugins;
  const ids = new Set<string>();
  if (!Array.isArray(plugins)) return ids;
  const sso = plugins.find((p) => (p as { id?: unknown } | null)?.id === 'sso') as { options?: { defaultSSO?: unknown } } | undefined;
  const presets = sso?.options?.defaultSSO;
  if (Array.isArray(presets)) {
    for (const preset of presets) {
      const id = (preset as { providerId?: unknown } | null)?.providerId;
      if (typeof id === 'string' && id) ids.add(id);
    }
  }
  return ids;
}

/**
 * The re-check after the stamp: a sign-in settled while its provider was being
 * deleted may have been stamped after the delete read the sessions it ends.
 * So once the provider is written on the session, the provider is read again,
 * and when it is gone (no `sys_sso_provider` row, and not one the plugin's own
 * options serve) the session is ended as the delete ends one
 * ({@link PROVIDER_DELETED_REASON}). A read or a write that fails is said at
 * `error`; the boot sweep ends a session of a provider that is gone. Never
 * throws.
 */
async function endSessionOfDeletedProvider(
  engine: IDataEngine | null | undefined,
  sessionId: string,
  providerId: string,
  ctx: unknown,
  logError: (message: string) => void,
): Promise<void> {
  if (!engine) return;
  if (configuredProviderIds(ctx).has(providerId)) return;
  const getSchema = (engine as unknown as { getSchema?: (name: string) => unknown }).getSchema;
  if (typeof getSchema === 'function' && !getSchema.call(engine, SSO_PROVIDER_OBJECT)) return;
  try {
    const reader = withSystemContext(engine);
    const rows = await reader.find(SSO_PROVIDER_OBJECT, { where: { provider_id: providerId }, fields: ['id'], limit: 1 } as never);
    if (Array.isArray(rows) && rows.length > 0) return;
    const now = Date.now();
    await reader.update(
      SESSION_OBJECT,
      { expires_at: new Date(now - 1000), revoked_at: new Date(now), revoke_reason: PROVIDER_DELETED_REASON },
      { where: { id: { $in: [sessionId] }, revoked_at: null }, multi: true, context: { isSystem: true } },
    );
  } catch (error) {
    logError(
      `[auth] Session ${sessionId} records SSO provider '${providerId}', but checking that the provider still `
        + 'exists, or ending the session after it was found deleted, FAILED: if the provider was deleted, the session stays '
        + 'live until the next boot ends it. Remedy: fix the cause; an administrator can revoke the session now '
        + `(POST /api/v1/auth/sys-session/revoke). Cause: ${(error as Error)?.message ?? String(error)}`,
    );
  }
}
