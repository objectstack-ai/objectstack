// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1, note of 2026-12-27] What a stored default visibility says.
 *
 * An object's `sharingModel` is one word for two answers: who reads a record
 * and who changes it, each the owner, the owner's side of a group ("own
 * company") or everyone. This module is the ONE place that splits the word.
 *
 * | value | reads | changes |
 * |---|---|---|
 * | `private` | owner | owner |
 * | `company_read` | own company | owner |
 * | `company_read_write` | own company | own company |
 * | `public_read` | everyone | owner |
 * | `public_read_company_write` | everyone | own company |
 * | `public_read_write` | everyone | everyone |
 *
 * ⛔ No reader compares the word itself. It asks {@link defaultVisibilityOf}
 * (an object) or {@link splitSharingModel} (a value), and two values are
 * compared per answer with {@link widensDefaultVisibility}: the words have no
 * one order, since `public_read` and `company_read_write` are each wider than
 * the other on one side.
 *
 * "Changes" is update and nothing else. Own company opens no delete and no
 * change of owner: those stay with the record's owner, write depth and Modify
 * All (ADR-0111 D3). For one who holds the transfer grant, an edit share and the
 * record's queue admit a change of owner too.
 */

import type { z } from 'zod';
import { isPlatformObjectSchema } from './field-customization';
import { resolveInjectedSystemColumns } from './injected-system-columns';
import { platformProvisionsStorage } from './injected-system-column-provenance';

/** The values with "own company" in one of the two answers. They need the column that names a record's company. */
export const COMPANY_SHARING_MODELS = Object.freeze(['company_read', 'company_read_write', 'public_read_company_write'] as const);

/** One of {@link COMPANY_SHARING_MODELS}. */
export type CompanySharingModel = (typeof COMPANY_SHARING_MODELS)[number];

/** Whether `value` is one of {@link COMPANY_SHARING_MODELS}. */
export function isCompanySharingModel(value: unknown): value is CompanySharingModel {
  return typeof value === 'string' && (COMPANY_SHARING_MODELS as readonly string[]).includes(value);
}

/** What the sharing service enforces for a value before "own company" is added: owner only, read-open, or open. */
export type DefaultVisibilityBucket = 'private' | 'read' | 'public';

/** One stored value, split. */
export interface DefaultVisibility {
  readonly bucket: DefaultVisibilityBucket;
  /** Beside the bucket, the people of the record's company read it. */
  readonly companyReads: boolean;
  /** Beside the bucket, the people of the record's company change it (update only). */
  readonly companyWrites: boolean;
}

const split = (bucket: DefaultVisibilityBucket, companyReads = false, companyWrites = false): DefaultVisibility =>
  Object.freeze({ bucket, companyReads, companyWrites });

const PRIVATE = split('private');
const PUBLIC = split('public');

const SPLIT: ReadonlyMap<unknown, DefaultVisibility> = new Map([
  ['private', PRIVATE],
  ['public_read', split('read')],
  ['public_read_write', PUBLIC],
  ['company_read', split('private', true)],
  ['company_read_write', split('private', true, true)],
  ['public_read_company_write', split('read', false, true)],
  // Decided by its master (ADR-0055), so the object itself keeps nobody out.
  ['controlled_by_parent', PUBLIC],
]);

/** Split a declared value. One that is not known is `private` (ADR-0090 D4: never silently public). */
export function splitSharingModel(value: unknown): DefaultVisibility {
  return SPLIT.get(value) ?? PRIVATE;
}

/** The value an object declares, flat or under `security`; `undefined` where it declares none. */
export function declaredSharingModel(object: unknown): unknown {
  const def = object as { sharingModel?: unknown; security?: { sharingModel?: unknown } | null } | null | undefined;
  return def?.sharingModel ?? def?.security?.sharingModel ?? undefined;
}

/**
 * The default visibility `object` is served with. An object that declares none
 * is `private`, and a platform object that declares none is open (ADR-0090 D1).
 * Tolerant of an unparsed definition.
 */
export function defaultVisibilityOf(object: unknown): DefaultVisibility {
  const declared = declaredSharingModel(object);
  if (declared !== undefined) return splitSharingModel(declared);
  return typeof object === 'object' && object !== null && isPlatformObjectSchema(object) ? PUBLIC : PRIVATE;
}

/** Who one answer reaches: 0 the owner, 1 the record's company, 2 everyone. */
export type DefaultVisibilityReach = 0 | 1 | 2;

const isSplit = (value: unknown): value is DefaultVisibility =>
  typeof value === 'object' && value !== null && ['private', 'read', 'public'].includes((value as DefaultVisibility).bucket);

/** How far each of the two answers of a value, or of one already split, reaches. Anything else reads as `private`. */
export function defaultVisibilityReach(value: unknown): { readonly read: DefaultVisibilityReach; readonly write: DefaultVisibilityReach } {
  const { bucket, companyReads, companyWrites } = isSplit(value) ? value : splitSharingModel(value);
  return {
    read: bucket !== 'private' ? 2 : companyReads ? 1 : 0,
    write: bucket === 'public' ? 2 : companyWrites ? 1 : 0,
  };
}

/**
 * Does a change from `from` to `to`, two values or two of them split, let more people read, or more people
 * change, a record? A change can widen one answer and narrow the other; it
 * widens then, so it is confirmed as one that does.
 */
export function widensDefaultVisibility(from: unknown, to: unknown): boolean {
  const before = defaultVisibilityReach(from);
  const after = defaultVisibilityReach(to);
  return after.read > before.read || after.write > before.write;
}

/** Does a change from `from` to `to` let fewer people read, or fewer people change, a record? */
export function narrowsDefaultVisibility(from: unknown, to: unknown): boolean {
  return widensDefaultVisibility(to, from);
}

/**
 * Do the records of `object` name a company? The platform writes one where a
 * record has a user owner and the platform stores the table. Tolerant of an
 * unparsed definition.
 */
export function objectRecordsNameACompany(object: unknown): boolean {
  if (typeof object !== 'object' || object === null || Array.isArray(object)) return false;
  return resolveInjectedSystemColumns(object).owningCompany && platformProvisionsStorage(object);
}

/**
 * The refusal of an "own company" value on `object`, or `undefined` where the
 * value can be enforced there. `value` is the object's own declaration, or an
 * adjustment's judged against the object it is for.
 */
export function companyDefaultVisibilityRefusal(object: unknown, value: unknown = declaredSharingModel(object)): string | undefined {
  if (!isCompanySharingModel(value) || objectRecordsNameACompany(object)) return undefined;
  const name = (object as { name?: unknown } | null | undefined)?.name;
  return (
    `Object \`${typeof name === 'string' ? name : '<unnamed>'}\` cannot take \`sharingModel: '${value}'\`: it opens records ` +
    "to the people of each record's own company, and the platform writes no company on this object's records. It does so " +
    "where a record has a user owner (`ownership: 'user'`, the default) and the platform stores the table. " +
    "Declare 'public_read' or 'public_read_write', or make the records user-owned."
  );
}

/** Refuse, at `sharingModel`, an "own company" value on an object whose records name none. */
export function refuseCompanyDefaultVisibilityWithoutCompany(object: unknown, ctx: z.RefinementCtx): void {
  const message = companyDefaultVisibilityRefusal(object);
  if (message !== undefined) ctx.addIssue({ code: 'custom', path: ['sharingModel'], message });
}

/**
 * [#48183] Refuse `sharing.controlledByParent.withinRecordCompany: true` where
 * nothing reads it, or where no record could meet it. `declared` is the key's
 * one reading (`controlledByParentWithinRecordCompany`, `object.zod.ts`).
 */
export function refuseDetailCompanyMisplaced(object: unknown, declared: boolean, ctx: z.RefinementCtx): void {
  if (!declared) return;
  const { name, sharingModel } = object as { name?: unknown; sharingModel?: unknown };
  const subject = `Object \`${typeof name === 'string' ? name : '<unnamed>'}\` declares \`sharing.controlledByParent.withinRecordCompany: true\``;
  const message = sharingModel !== 'controlled_by_parent'
    ? `${subject} under ${typeof sharingModel === 'string' ? `'${sharingModel}'` : 'no sharingModel'}. It is read only on a ` +
      "`sharingModel: 'controlled_by_parent'` detail, where it holds a row that follows its master to the row's own company. " +
      "Delete the key. To open records to the people of their company, declare `sharingModel: 'company_read'`."
    : objectRecordsNameACompany(object) ? undefined
      : `${subject}, and the platform writes no company on this object's records. It does so where a record has a user ` +
        "owner (`ownership: 'user'`, the default) and the platform stores the table. Delete the key, or make the records user-owned.";
  if (message !== undefined) ctx.addIssue({ code: 'custom', path: ['sharing', 'controlledByParent', 'withinRecordCompany'], message });
}
