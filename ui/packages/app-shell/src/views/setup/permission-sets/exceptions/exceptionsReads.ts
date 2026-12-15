// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reads of a set's personal-exception section (objectstack#41281): the
 * set's `sys_user_permission_set` rows and the people they name (holder and
 * granter), through the data door the caller's own grants govern — the same
 * reads the positions' members tab makes of `sys_user_position`.
 */

import { MEMBER_PAGE_SIZE, truncatedAnswer } from '../../positions/members/membersModel.js';
import { readPeople, type MemberPerson, type MembersReadSource } from '../../positions/members/membersReads.js';
import { GRANT_OBJECT, GRANT_SET_FIELD, exceptionRowsOf, isRowOfSet, type ExceptionRow } from './exceptionsModel.js';

export interface ExceptionsData {
  /** Every row of the set, ended ones included (an add replaces a person's ended row). */
  rows: ExceptionRow[];
  /** The server holds more rows than were read. */
  truncated: boolean;
  people: Map<string, MemberPerson>;
}

/** Read the rows of the set `name` (held by `packageId`, or `null`) and the people they name. A refused read rejects. */
export async function readExceptionsData(source: MembersReadSource, name: string, packageId: string | null): Promise<ExceptionsData> {
  const res = await source.find(GRANT_OBJECT, { $filter: { [GRANT_SET_FIELD]: name }, $top: MEMBER_PAGE_SIZE });
  const all = exceptionRowsOf(res);
  const rows = all.filter((r) => isRowOfSet(r, name, packageId));
  const people = await readPeople(source, rows.flatMap((r) => [r.userId, r.grantedBy ?? '']));
  return { rows, truncated: truncatedAnswer(res, all.length), people };
}
