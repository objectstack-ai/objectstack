// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An address-change confirmation link opened with no session does not move
 * the address of an account enrolled in a second factor.
 *
 * Up to better-auth 1.7.12, `GET /verify-email` with a change-email token
 * moved the address AND signed the account in, so the two-factor plugin's
 * sign-in challenge answered the request (`twoFactorRedirect`) and no usable
 * session was issued. better-auth 1.7.29 no longer signs anyone in from that
 * link, so there is no challenge left on this door, and an enrolled
 * account's address would move on the strength of the mailbox alone.
 *
 * The maintainer's ruling: such a link, opened with no session, is refused
 * before the endpoint runs with the existing `401 UNAUTHENTICATED` and
 * nothing is written; the account holder signs in (passing the second
 * factor) and opens the link again. Only a session OF THE BOUND ACCOUNT
 * admits: a caller signed in as any other account gets the same refusal
 * (the vendor refuses that case too, but this guarantee does not rest on
 * it). An account with no second factor keeps the vendor's link behaviour.
 *
 * Only a token the vendor itself would act on is judged: signed with the
 * auth secret (HS256), carrying `updateTo` and the bound `userId`. The
 * session is read through the hook-order-independent `resolveActor`, so a
 * bearer caller counts as signed in. Enrollment is `sys_user.two_factor_enabled`;
 * a manager with no data engine (one on the vendor's own adapter, outside
 * this plugin) reads the same account through that adapter
 * (`internalAdapter.findUserById`, `twoFactorEnabled`). A read that fails,
 * or finds no account, refuses: an unreadable enrollment is not taken as
 * none.
 */

import type { IDataEngine } from '@objectstack/core';
import { VERIFY_EMAIL_LINK_PATH } from './change-email-link-lockout.js';

/** The members of `AuthManager` this reads. */
export interface ChangeEmailLinkSecondFactorHost {
  getDataEngine(): IDataEngine | undefined;
  resolveActor(ctx: any): Promise<{ userId: string } | null>;
}

/** The refusal's message, shown to the person who opened the link. */
export const CHANGE_EMAIL_LINK_SIGN_IN_MESSAGE =
  'Sign in to confirm the address change, then open the link again.';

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

/** Whether the account is enrolled in a second factor; a failed read answers `true`. */
async function enrolledInSecondFactor(engine: IDataEngine, userId: string): Promise<boolean> {
  try {
    const row = (await engine.findOne('sys_user', {
      where: { id: userId },
      fields: ['id', 'two_factor_enabled'],
      context: { isSystem: true, positions: [], permissions: [] },
    } as never)) as { two_factor_enabled?: unknown } | null | undefined;
    const value = row?.two_factor_enabled;
    return value === true || value === 1;
  } catch {
    return true;
  }
}

/**
 * Enrollment read through the vendor's own adapter, for a manager with no data
 * engine. A read that throws, or finds no account, answers `true`.
 */
async function enrolledThroughVendorAdapter(ctx: any, userId: string): Promise<boolean> {
  try {
    const user = await ctx?.context?.internalAdapter?.findUserById(userId);
    if (!user) return true;
    const value = (user as { twoFactorEnabled?: unknown }).twoFactorEnabled;
    return value === true || value === 1;
  } catch {
    return true;
  }
}

/**
 * Refuse a change-email link for an account enrolled in a second factor
 * unless the caller is signed in as that account. A no-op on every other
 * path and token, and for the bound account's own session.
 */
export async function refuseSessionlessChangeEmailLinkForSecondFactor(
  this: ChangeEmailLinkSecondFactorHost,
  ctx: any,
): Promise<void> {
  if (ctx?.path !== VERIFY_EMAIL_LINK_PATH) return;
  const userId = await changeEmailTokenAccount(ctx);
  if (!userId) return;
  const actor = await this.resolveActor(ctx);
  if (actor && actor.userId === userId) return;
  const engine = this.getDataEngine();
  const enrolled = engine
    ? await enrolledInSecondFactor(engine, userId)
    : await enrolledThroughVendorAdapter(ctx, userId);
  if (!enrolled) return;
  const { APIError } = await import('better-auth/api');
  throw new APIError('UNAUTHORIZED', { code: 'UNAUTHENTICATED', message: CHANGE_EMAIL_LINK_SIGN_IN_MESSAGE });
}
