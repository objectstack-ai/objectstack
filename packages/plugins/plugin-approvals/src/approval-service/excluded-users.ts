// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46497] The people an approval step's `excludeUsersInFields` keeps from
 * approving: who they are, and where the request keeps them.
 *
 * ## Read once, as the request opens
 *
 * The step names fields of the record. {@link readExcludedUsers} reads them
 * from the live record as the request opens, and the request keeps the answer.
 * Every later door (the decision, the reassignment, the SLA escalation, the
 * look-up of a position by company) reads what the request keeps
 * ({@link excludedUserIdsOf}), so emptying the field while the request waits
 * lets nobody in.
 *
 * A record, an account or a field that cannot be read does not open the step.
 * An approver found from an older copy of the record is at worst the wrong
 * person to ask; an exclusion read from one lets in the person it names.
 *
 * ## Where it is kept
 *
 * In `prior_values_json`, by field, never in `node_config_json`: the ids are
 * values of the record, and a reader who may not read the field must not read
 * them off the request. That column is narrowed per reader and per field on
 * every generic read (`payload-redaction.ts`) and guarded in filters
 * (`payload-predicate-guard.ts`).
 */

import type { EngineQueryOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { isObjectAbsentError } from '@objectstack/types';
import type { ApprovalEngine, ApprovalServiceOptions } from './options.js';
import { parseJson } from './parse-json.js';
import { holdersOfAddresses, isEmailAddress } from './person-address.js';
import { csvSplit } from './rows.js';

/** The member of `prior_values_json` that holds the people, by the field that names them. */
export const EXCLUDED_USERS_MEMBER = 'excluded_users';

/** The user ids each field named as the request opened; an empty list for a field that named nobody. */
export type ExcludedUsers = Readonly<Record<string, readonly string[]>>;

export interface ExcludedUsersDeps {
  readonly engine: ApprovalEngine;
  readonly systemContext: ExecutionContext;
  readonly logger?: ApprovalServiceOptions['logger'];
}

/** The fields a step's configuration names, none when it does not use the option. */
export function excludedUserFields(config: { excludeUsersInFields?: unknown } | null | undefined): string[] {
  const named = config?.excludeUsersInFields;
  return Array.isArray(named) ? [...new Set(named.map((field) => String(field ?? '').trim()).filter(Boolean))] : [];
}

/** The accounts of `ids`: id → the email it carries. A store without `sys_user` has none; any other failed read throws. */
async function accountsOf(deps: ExcludedUsersDeps, ids: readonly string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (!ids.length) return out;
  let rows: unknown;
  try {
    rows = await deps.engine.find('sys_user', {
      where: { id: { $in: [...ids] } }, fields: ['id', 'email'], limit: ids.length, context: deps.systemContext,
    } satisfies EngineQueryOptions);
  } catch (err) {
    if (isObjectAbsentError(err, 'sys_user')) return out;
    throw err;
  }
  for (const row of (Array.isArray(rows) ? rows : []) as Array<Record<string, unknown>>) {
    if (row?.id != null) out.set(String(row.id), row.email ? String(row.email) : null);
  }
  return out;
}

/**
 * The people `fields` of the record hold now. `record` is the live record, or
 * `undefined` where it could not be read. Throws, before anything is written,
 * where the answer is not known: the step then does not open.
 */
export async function readExcludedUsers(
  deps: ExcludedUsersDeps,
  input: { fields: readonly string[]; object: string; recordId: string; nodeId: string; record: Record<string, unknown> | undefined },
): Promise<ExcludedUsers> {
  const step = `approval node '${input.nodeId}' on ${input.object}/${input.recordId}`;
  if (!input.record) {
    throw new Error(
      `INVALID_STATE: ${step} keeps the people in ${input.fields.map((f) => `'${f}'`).join(', ')} from approving `
      + '(excludeUsersInFields), and the record could not be read, so who they are is not known. The node does not '
      + 'open. Run the flow again once the record can be read.',
    );
  }
  let declared: Record<string, unknown> | undefined;
  try {
    declared = (deps.engine.getSchema?.(input.object) as { fields?: Record<string, unknown> } | undefined)?.fields;
  } catch {
    declared = undefined;
  }
  const unknown = input.fields.filter((field) => !(field in input.record!) && !(declared && field in declared));
  if (unknown.length) {
    throw new Error(
      `VALIDATION_FAILED: ${step} names ${unknown.map((f) => `'${f}'`).join(', ')} in excludeUsersInFields, and `
      + `'${input.object}' has no such field, so who it keeps from approving is not known. The node does not open. `
      + 'Name a user field of the object.',
    );
  }
  const values = new Map(input.fields.map((field) => [field, csvSplit(input.record![field])] as const));
  let holders: ReadonlyMap<string, readonly string[]>;
  let accounts: Map<string, string | null>;
  try {
    const all = [...new Set([...values.values()].flat())];
    holders = await holdersOfAddresses(deps, all);
    accounts = await accountsOf(deps, all.filter((value) => !isEmailAddress(value)));
  } catch (err) {
    throw new Error(
      `INVALID_STATE: ${step} keeps people named by the record from approving (excludeUsersInFields), and their `
      + `accounts could not be read (${err instanceof Error ? err.message : String(err)}). The node does not open. `
      + 'Run the flow again once they can be read.',
    );
  }
  const out: Record<string, readonly string[]> = {};
  for (const [field, named] of values) {
    out[field] = [...new Set(named.flatMap((value) => (isEmailAddress(value) ? holders.get(value) ?? [] : [value])))];
    const nobody = named.filter((value) => (isEmailAddress(value) ? !holders.has(value) : !accounts.has(value)));
    if (nobody.length) {
      deps.logger?.warn?.(
        `[approvals] ${step}: '${field}', which excludeUsersInFields names, holds a value that is no user account, so it `
        + 'keeps nobody from approving. Point the option at a field that holds users.',
        { object: input.object, recordId: input.recordId, field, values: nobody.length },
      );
    }
  }
  return out;
}

/**
 * The user ids request `raw` keeps from approving, each once; none where its
 * step does not use the option. Throws where the step uses it and the request
 * does not hold the answer: nobody is let in on a guess.
 */
export function excludedUserIdsOf(raw: Record<string, unknown> | null | undefined): string[] {
  const fields = excludedUserFields(parseJson<{ excludeUsersInFields?: unknown } | null>(raw?.node_config_json, null));
  if (!fields.length) return [];
  const kept = parseJson<Record<string, unknown> | null>(raw?.prior_values_json, null)?.[EXCLUDED_USERS_MEMBER];
  const byField = kept !== null && typeof kept === 'object' && !Array.isArray(kept) ? kept as Record<string, unknown> : undefined;
  if (!byField || !fields.every((field) => Array.isArray(byField[field]))) {
    throw new Error(
      `INVALID_STATE: request '${String(raw?.id ?? '')}' is at a step that keeps the people named by its record from `
      + 'approving (excludeUsersInFields), and the request does not hold who they are. It can be rejected or recalled, '
      + 'and the record sent for approval again.',
    );
  }
  return [...new Set(fields.flatMap((field) => (byField[field] as unknown[]).map(String)))];
}

/** {@link excludedUserIdsOf} for a read that shows a request and must not fail on one: `undefined` where it is not known. */
export function excludedUserIdsShown(raw: Record<string, unknown> | null | undefined): string[] | undefined {
  try {
    return excludedUserIdsOf(raw);
  } catch {
    return undefined;
  }
}

/** The slate slots `ids` act under without naming one: their user ids and the emails their accounts carry. */
export async function slotsOfUsers(deps: ExcludedUsersDeps, ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return [];
  const accounts = await accountsOf(deps, ids);
  return [...new Set(ids.flatMap((id) => { const email = accounts.get(id); return email ? [id, email] : [id]; }))];
}
