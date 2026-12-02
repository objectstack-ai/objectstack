// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0069 D2 on the address-change confirmation link: a locked account's
 * address is not moved by opening the link.
 *
 * Up to better-auth 1.7.12, `GET /verify-email` with a change-email token
 * moved the address AND opened a session for the account, so the lock's
 * refusal at `session.create.before` (`refuseLockedAccountSession`) answered
 * the request, and the address change it was part of did not land.
 * better-auth 1.7.29 no longer signs anyone in from that link ("Opening a
 * change email link no longer signs the user in", vendor changelog), so that
 * refusal has no session to refuse, and a locked account's address would
 * move. This keeps the answer the door gave: refused before the endpoint
 * runs, with the answer password sign-in gives under the deployment's
 * `lockoutRefusal` (`lockedAccountRefusal`), and nothing written.
 *
 * Only a token the vendor itself would act on is judged: signed with the
 * auth secret (HS256, as the vendor verifies it), carrying `updateTo` and
 * the `userId` the vendor binds the token to since 1.7.29. Any other token,
 * an expired one included, falls through to the vendor's own answer.
 * Lockout off (`lockoutThreshold` 0) or an expired lock admits. A read that
 * fails falls through too: the vendor still refuses what it refuses, and the
 * lock is a sign-in control that this door no longer passes through.
 */

import type { IDataEngine } from '@objectstack/core';
import { lockedAccountRefusal } from './sign-in-lockout-refusal.js';

/** better-auth's email verification door, which also applies a change-email link. */
export const VERIFY_EMAIL_LINK_PATH = '/verify-email';

/** The members of `AuthManager` this reads. */
export interface ChangeEmailLinkLockoutHost {
  readonly config: { lockoutThreshold?: unknown; lockoutRefusal?: unknown };
  getDataEngine(): IDataEngine | undefined;
}

/** The account a change-email token is bound to, or `undefined` when it is not such a token. */
async function changeEmailTokenAccount(ctx: any): Promise<string | undefined> {
  const token = ctx?.query?.token;
  const secret = ctx?.context?.secret;
  if (typeof token !== 'string' || token === '' || typeof secret !== 'string' || secret === '') return undefined;
  try {
    const { jwtVerify } = await import('jose');
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ['HS256'] });
    const updateTo = (payload as { updateTo?: unknown }).updateTo;
    const userId = (payload as { userId?: unknown }).userId;
    if (typeof updateTo !== 'string' || updateTo === '') return undefined;
    return typeof userId === 'string' && userId !== '' ? userId : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Refuse a change-email confirmation link for an account whose lock holds.
 * A no-op on every other path and every other token.
 */
export async function refuseChangeEmailLinkForLockedAccount(
  this: ChangeEmailLinkLockoutHost,
  ctx: any,
): Promise<void> {
  if (ctx?.path !== VERIFY_EMAIL_LINK_PATH) return;
  if ((Number(this.config.lockoutThreshold) || 0) <= 0) return;
  const userId = await changeEmailTokenAccount(ctx);
  if (!userId) return;
  const engine = this.getDataEngine();
  if (!engine) return;
  let lockedUntil: unknown;
  try {
    const row = (await engine.findOne('sys_user', {
      where: { id: userId },
      fields: ['id', 'locked_until'],
      context: { isSystem: true, positions: [], permissions: [] },
    } as never)) as { locked_until?: unknown } | null | undefined;
    lockedUntil = row?.locked_until;
  } catch {
    return;
  }
  if (lockedUntil === null || lockedUntil === undefined || lockedUntil === '') return;
  const at = new Date(lockedUntil as string | number | Date).getTime();
  if (!Number.isFinite(at) || at <= Date.now()) return;
  throw await lockedAccountRefusal(this.config.lockoutRefusal);
}
