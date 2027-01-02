// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Which of the people a slate names are current members of the organization it
// is built in, and which of them are banned. One directory read per batch of
// people for each question, asked by every expansion
// in `ApproverHolders` and, for the people an approver names one by one, by
// `ApproverResolver`. A module of the service: it imports nothing from
// `../approval-service.ts` and declares no execution context of its own; its
// reads are the system's, made with the one system context the host hands it.

import { hasPlatformAdminStanding, isGrantActive, isUserBanInForce, USER_BAN_FIELDS } from '@objectstack/core';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { isObjectAbsentError } from '@objectstack/types';
import type { ApprovalEngine, ApprovalServiceOptions } from './options.js';
import { MEMBER_SCREEN_READ_LIMIT } from './approver-directory.js';

/** What a membership reading is made with. */
export interface CurrentMembersDeps {
  readonly engine: ApprovalEngine;
  readonly logger?: ApprovalServiceOptions['logger'];
  /** The host's one system context, which every read here is made with. */
  readonly systemContext: ExecutionContext;
}

/**
 * The columns a membership is read by. The ADR-0091 validity bounds are named
 * as the authorization resolver names them: `sys_member` declares neither
 * today, a read names an undeclared column to no effect, and a row without
 * bounds is current. So the two keep one answer the day the object has them.
 */
const MEMBERSHIP_FIELDS = ['user_id', 'organization_id', 'valid_from', 'valid_until'];

/** The organization a `sys_member` row makes its person a CURRENT member of; `''` for none. */
function currentOrganizationOf(row: Record<string, unknown>, nowMs: number): string {
  return isGrantActive(row, nowMs) ? String(row?.organization_id ?? '') : '';
}

/** How many platform-standing resolutions run at a time. */
const STANDING_BATCH = 8;

/** What a failed membership read answers: nobody is reported, and nobody was judged. */
const JUDGED_NOBODY: ReadonlyMap<string, readonly string[]> = new Map();

/** Was this the answer of {@link peopleOutsideOrganization} to a read that failed, so nobody was judged? */
export const membershipsUnread = (outside: ReadonlyMap<string, readonly string[]>): boolean => outside === JUDGED_NOBODY;

/**
 * [ADR-0093 D8.1, as amended] The people of `userIds` who are NOT current
 * members of `organizationId`, each with the other organizations they are a
 * current member of (empty when there is none). Whoever decides on a
 * request is a member of its organization, so a slate is built from the people
 * this leaves out of its answer.
 *
 * Nobody is reported, so the slate is left as it was resolved, when:
 *
 *  - there is no organization to be a member of (a request that carries none):
 *    the slate is left as it was resolved, and each door asks the person who
 *    acts whether they are a member anywhere ({@link holdsNoMembership});
 *  - the deployment keeps no memberships ({@link deploymentKeepsMemberships}):
 *    it has no `sys_member` object, or no row of any organization. An
 *    organization none of whose rows are left is NOT that case: in a deployment
 *    that keeps memberships it has no member, so everyone is reported;
 *  - the read failed, or came back at {@link MEMBER_SCREEN_READ_LIMIT} and may
 *    be missing the very row that proves a membership. A live slate is never
 *    emptied on evidence nobody could read; it is logged, and each door judges
 *    the person again when they act. A caller that decides a person's ACT here,
 *    and not a slate, passes `onUnread: 'throw'` and is told instead.
 *
 * A person in platform-administrator standing is not reported: that standing is
 * the deployment's, not a membership (`hasPlatformAdminStanding`, the one
 * per-user predicate).
 *
 * One read for the whole batch, never one per person. One more, of a single
 * row, only when nobody in the batch holds a row at all: it tells a deployment
 * that keeps memberships from one that does not. The standing is asked only of
 * the people the reads found outside.
 */
export async function peopleOutsideOrganization(
  deps: CurrentMembersDeps,
  userIds: Iterable<string>,
  organizationId: string | null | undefined,
  onUnread: 'keep' | 'throw' = 'keep',
): Promise<ReadonlyMap<string, readonly string[]>> {
  const nobody: ReadonlyMap<string, readonly string[]> = new Map();
  const org = organizationId ? String(organizationId) : '';
  // An address (`kind:value`) is no person's id, so there is no one to judge.
  const people = [...new Set([...userIds].map(String).filter((id) => id && !id.includes(':')))];
  if (!org || !people.length) return nobody;

  const outside = new Map<string, readonly string[]>();
  try {
    const rows = await deps.engine.find('sys_member', {
      where: { user_id: people.length === 1 ? people[0] : { $in: people } },
      fields: MEMBERSHIP_FIELDS,
      limit: MEMBER_SCREEN_READ_LIMIT,
      context: deps.systemContext,
    } satisfies EngineQueryOptions);
    const list = Array.isArray(rows) ? rows : [];
    if (list.length >= MEMBER_SCREEN_READ_LIMIT) {
      if (onUnread === 'throw') throw new Error(`the memberships of ${people.length} person(s) could not be read to completion`);
      deps.logger?.warn?.(
        `[approvals] the membership read behind an approver slate returned ${list.length} 'sys_member' rows, at or `
        + `above its ${MEMBER_SCREEN_READ_LIMIT}-row cap, so it may be truncated. The slate is left as it was `
        + `resolved rather than risk dropping a person whose membership fell outside the read.`,
        { requestOrganizationId: org, rowsRead: list.length },
      );
      return JUDGED_NOBODY;
    }
    if (!list.length && !await deploymentKeepsMemberships(deps)) return nobody;
    const nowMs = Date.now();
    const organizationsOf = new Map<string, string[]>();
    for (const row of list as Array<Record<string, unknown>>) {
      const named = currentOrganizationOf(row, nowMs);
      if (!named) continue;
      const user = String(row?.user_id ?? '');
      const seen = organizationsOf.get(user);
      if (seen) seen.push(named); else organizationsOf.set(user, [named]);
    }
    for (const person of people) {
      const held = organizationsOf.get(person) ?? [];
      if (!held.includes(org)) outside.set(person, held);
    }
  } catch (err) {
    if (!isObjectAbsentError(err, 'sys_member')) {
      if (onUnread === 'throw') throw err;
      deps.logger?.warn?.(
        '[approvals] who is a member of the request\'s organization could not be read, so the approver slate is left '
        + 'as it was resolved; each approver\'s membership is judged again when they act. Fix the read (see error).',
        { requestOrganizationId: org, error: err instanceof Error ? err.message : String(err) },
      );
      return JUDGED_NOBODY;
    }
    return nobody;
  }

  const absent = [...outside.keys()];
  for (let at = 0; at < absent.length; at += STANDING_BATCH) {
    const batch = absent.slice(at, at + STANDING_BATCH);
    const standings = await Promise.all(batch.map((person) => hasPlatformAdminStanding(deps.engine, person)));
    batch.forEach((person, i) => { if (standings[i]) outside.delete(person); });
  }
  return outside;
}

/**
 * [#47939] The people of `userIds` whose ban is in force
 * (`isUserBanInForce`, the one predicate every door asks): they cannot sign
 * in, so a slot of theirs would wait for good. One read for the whole batch.
 *
 * Nobody is reported where the read failed or there is no `sys_user`: a live
 * slate is never emptied on evidence nobody could read.
 */
export async function bannedAmong(deps: CurrentMembersDeps, userIds: Iterable<string>): Promise<ReadonlySet<string>> {
  const people = [...new Set([...userIds].map(String).filter((id) => id && !id.includes(':')))];
  if (!people.length) return new Set();
  try {
    const rows = await deps.engine.find('sys_user', {
      where: { id: people.length === 1 ? people[0] : { $in: people } },
      fields: [...USER_BAN_FIELDS], limit: people.length, context: deps.systemContext,
    } satisfies EngineQueryOptions);
    const nowMs = Date.now();
    return new Set((Array.isArray(rows) ? rows : []).filter((row) => isUserBanInForce(row, nowMs)).map((row) => String(row.id)));
  } catch (err) {
    if (!isObjectAbsentError(err, 'sys_user')) {
      deps.logger?.warn?.(
        '[approvals] who of an approver slate is banned could not be read, so the slate is left as it was resolved. '
        + 'Fix the read (see error).',
        { error: err instanceof Error ? err.message : String(err) },
      );
    }
    return new Set();
  }
}

/**
 * Does this deployment keep memberships at all: is there one `sys_member` row,
 * of any organization? `false` for a deployment without the object. A failed
 * read throws.
 *
 * ⛔ Asked of the deployment and never of one organization: an organization
 * whose last member was removed has no row either, and reading that as "keeps
 * none" would leave its approvers unjudged from that removal on. A removal can
 * bring this answer about only where it takes the last row of the deployment.
 */
export async function deploymentKeepsMemberships(deps: CurrentMembersDeps): Promise<boolean> {
  try {
    const rows = await deps.engine.find('sys_member', {
      where: {}, fields: ['id'], limit: 1, context: deps.systemContext,
    } satisfies EngineQueryOptions);
    return Array.isArray(rows) && rows.length > 0;
  } catch (err) {
    if (isObjectAbsentError(err, 'sys_member')) return false;
    throw err;
  }
}

/**
 * Is `userId` a member of no organization at all, in a deployment that keeps
 * memberships: the question a record that names no organization is asked with
 * (`isOutsideEveryOrganization`, `@objectstack/core`), for a door that has no
 * session to read the answer off. A person in platform-administrator standing
 * needs no membership. A failed read throws.
 */
export async function holdsNoMembership(deps: CurrentMembersDeps, userId: string): Promise<boolean> {
  if (!await deploymentKeepsMemberships(deps)) return false;
  const rows = await deps.engine.find('sys_member', {
    where: { user_id: userId }, fields: MEMBERSHIP_FIELDS, limit: MEMBER_SCREEN_READ_LIMIT, context: deps.systemContext,
  } satisfies EngineQueryOptions);
  const nowMs = Date.now();
  if ((Array.isArray(rows) ? rows : []).some((row: Record<string, unknown>) => currentOrganizationOf(row, nowMs))) return false;
  return !await hasPlatformAdminStanding(deps.engine, userId);
}

/**
 * {@link peopleOutsideOrganization} for one slate built person by person: the
 * answers are kept for the slate, so a batch asked ahead ({@link prime}) is one
 * read however many people it names, and a person met again costs none.
 */
export class SlateMembership {
  private readonly verdicts = new Map<string, boolean>();
  private readonly unjudged = new Set<string>();

  constructor(
    private readonly deps: CurrentMembersDeps,
    readonly organizationId: string | null | undefined,
  ) {}

  /** Read the membership of every person in `userIds` not read yet, in one batch. */
  async prime(userIds: Iterable<string>): Promise<void> {
    const unread = [...new Set(userIds)].filter((id) => id && !this.verdicts.has(id));
    if (!unread.length) return;
    const outside = await peopleOutsideOrganization(this.deps, unread, this.organizationId);
    for (const id of unread) {
      this.verdicts.set(id, outside.has(id));
      if (membershipsUnread(outside)) this.unjudged.add(id);
    }
  }

  /** Could the membership of `userId` be read? Where it could not, no ban of theirs is judged either. */
  async isJudged(userId: string): Promise<boolean> {
    await this.prime([userId]);
    return !this.unjudged.has(userId);
  }

  /** Is `userId` outside the slate's organization, so no slot opens for them? */
  async isOutside(userId: string): Promise<boolean> {
    if (!userId) return false;
    await this.prime([userId]);
    return this.verdicts.get(userId) === true;
  }
}
