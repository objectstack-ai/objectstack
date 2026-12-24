// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { HookContext } from '@objectstack/spec/data';
import { storedHookRow } from '@objectstack/core';

type Row = Record<string, unknown>;

/** One `sys_member` update, by the organization it found the membership in and the one it left it in. */
export interface MovedMembership {
  userId: string | null;
  before: string | null;
  after: string | null;
  memberRowId: string | undefined;
}

function rowOf(value: unknown): Row | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : undefined;
}

function idOf(value: unknown): string | null {
  return value == null || String(value) === '' ? null : String(value);
}

/**
 * What an `afterUpdate` of `sys_member` did to the membership's organization,
 * read off the row as stored and its pre-image (`storedHookRow`), whatever an
 * app's hook did to the write's context. The payload speaks only where the
 * stored side names no organization: a driver that does not echo the column, no
 * row read back, or no pre-image. `undefined`: the write names no organization.
 */
export function movedMembershipOf(ctx: HookContext): MovedMembership | undefined {
  const stored = storedHookRow(ctx);
  const previous = rowOf(stored.previous);
  const result = rowOf(stored.result);
  const data = rowOf((ctx?.input as { data?: unknown } | undefined)?.data);
  const written = previous && result && 'organization_id' in result ? result : data;
  if (!written || !('organization_id' in written)) return undefined;
  return {
    userId: idOf(previous?.user_id) ?? idOf(result?.user_id) ?? idOf(data?.user_id),
    before: idOf(previous?.organization_id),
    after: idOf(written.organization_id),
    memberRowId: idOf(previous?.id) ?? idOf(result?.id) ?? idOf(ctx?.input?.id) ?? undefined,
  };
}
