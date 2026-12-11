// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { CleanedWhere } from 'better-auth/adapters';
import { SystemObjectName } from '@objectstack/spec/system';

/**
 * [#40648] The one join the ObjectQL adapter fills itself: better-auth's
 * `findSession` — the session by its token, with `join: { user: true }`,
 * no projection. `null` for every other read, whose join the factory then
 * answers with its own fallback query, as before `advanced.database.joins`
 * was turned on (`auth-manager-auth-instance.ts`).
 */
export interface SessionUserJoin {
  /** The join key the factory reads back: better-auth's model name for `user`. */
  userModel: string;
  /** The session column naming the user (the factory's `on.from`). */
  from: string;
}

export function sessionUserJoinOf(
  objectName: string,
  where: readonly CleanedWhere[] | undefined,
  select: readonly string[] | undefined,
  join: unknown,
): SessionUserJoin | null {
  if (objectName !== SystemObjectName.SESSION) return null;
  if (select && select.length > 0) return null;
  if (!join || typeof join !== 'object') return null;
  const entries = Object.entries(join as Record<string, any>);
  if (entries.length !== 1) return null;
  const [userModel, config] = entries[0]!;
  // better-auth names the user model `sys_user` here (`auth-schema-config.ts`);
  // its default name `user` bridges to the same object (`AUTH_MODEL_TO_PROTOCOL`).
  if (userModel !== SystemObjectName.USER && userModel !== 'user') return null;
  if (!config || config.relation !== 'one-to-one' || config.on?.to !== 'id' || typeof config.on?.from !== 'string') return null;
  if (!where || where.length !== 1) return null;
  const [clause] = where;
  if (clause!.field !== 'token' || (clause!.operator ?? 'eq') !== 'eq') return null;
  if (typeof clause!.value !== 'string' || clause!.value.length === 0) return null;
  return { userModel, from: config.on.from };
}
