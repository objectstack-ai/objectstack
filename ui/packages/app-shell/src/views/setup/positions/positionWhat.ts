// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The position page's 能做什么 tab (objectstack#41279): its read and the
 * words its cells say. The answer is the server's
 * (`GET /security/positions/:name/object-access`, the security service's
 * `describePositionObjectAccess`): every verb, record depth and source set is
 * computed there from the resolver enforcement uses, and so are each object's
 * field mask and the capabilities the sets grant (#41447). ⛔ Nothing here merges
 * sets or reads a grant bit (ruling 6416233738 Q1, ADR-0131 D4); this file
 * only places the answer.
 */

import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import type { PositionsCopyKey } from './positionsCopy.js';

type DescribePositionObjectAccess = ReturnType<ObjectStackAdapter['getClient']>['security']['describePositionObjectAccess'];
/** The answer (`PositionObjectAccess` of `@objectstack/spec/contracts`, through the client). */
export type PositionObjectAccessAnswer = Awaited<ReturnType<DescribePositionObjectAccess>>;
export type PositionObjectAccessRow = PositionObjectAccessAnswer['objects'][number];
export type PositionCapabilityRow = PositionObjectAccessAnswer['capabilities'][number];
type Scope = PositionObjectAccessRow['readScope'];

/** The built-in position held through derived standing, which no set describes. */
export const PLATFORM_ADMIN_POSITION = 'platform_admin';

/** The verb columns, in the mockup's order. */
export const VERB_COLUMNS = [
  { key: 'allowRead', label: 'what.colRead' },
  { key: 'allowCreate', label: 'what.colCreate' },
  { key: 'allowEdit', label: 'what.colEdit' },
  { key: 'allowDelete', label: 'what.colDelete' },
  { key: 'allowDeleteOwn', label: 'what.colDeleteOwn' },
  { key: 'allowExport', label: 'what.colExport' },
  { key: 'allowTransfer', label: 'what.colTransfer' },
] as const satisfies ReadonlyArray<{ key: keyof PositionObjectAccessRow; label: PositionsCopyKey }>;

/** The words for a record depth; `null` is "the object's default decides". */
export function scopeCopyKey(scope: Scope): PositionsCopyKey {
  switch (scope) {
    case 'own':
      return 'scope.own';
    case 'own_and_reports':
      return 'scope.own_and_reports';
    case 'unit':
      return 'scope.unit';
    case 'unit_and_below':
      return 'scope.unit_and_below';
    case 'company':
      return 'scope.company';
    case 'org':
      return 'scope.org';
    default:
      return 'what.scope.default';
  }
}

/** Whether a depth needs the enterprise hierarchy resolver (the open-source edition reads it as own). */
export function isLevelScope(scope: Scope): boolean {
  return scope === 'unit' || scope === 'unit_and_below';
}

/** The status the client stamps on a refused call (`httpStatus`, from `res.status`). */
export function httpStatusOf(err: unknown): number | undefined {
  const status = (err as { httpStatus?: unknown } | null | undefined)?.httpStatus;
  return typeof status === 'number' ? status : undefined;
}

/** A failed call's words: the client throws an `Error` carrying the server's message. */
export function failureText(err: unknown): string {
  const message = (err as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' && message ? message : String(err);
}

/**
 * The sets a row's grants come from, as the page names them: the set's label,
 * marked when it reaches the position through everyone or the member baseline.
 */
export function sourcesOf(
  row: PositionObjectAccessRow,
  answer: PositionObjectAccessAnswer,
  labelOf: (name: string) => string,
  everyoneMark: (label: string) => string,
): string[] {
  const via = new Map(answer.permissionSets.map((s) => [s.name, s.via] as const));
  return row.grantedBy.map((name) => {
    const label = labelOf(name);
    return via.get(name) === 'position' ? label : everyoneMark(label);
  });
}

/**
 * [#41447] The fields a holder is not served whole — the 字段 column's count,
 * the mockup's 「N 个受限」. The read states are the server's (`fields`: hidden,
 * masked or readable, as `explain`'s field layer reports them); this counts a
 * field it serves hidden or masked, and a field it locks where the object
 * grants a write at all (create or edit) — on a read-only object a lock
 * restricts nothing. A field the server does not list follows the object grant.
 */
export function restrictedFieldsOf(row: PositionObjectAccessRow): PositionObjectAccessRow['fields'] {
  const writable = row.allowCreate || row.allowEdit;
  return row.fields.filter((f) => f.read !== 'readable' || (writable && !f.editable));
}

/**
 * The sets a capability comes from, as the page names them — {@link sourcesOf}'s
 * words for an object row, so the two lists mark everyone's sets alike.
 */
export function capabilitySourcesOf(
  capability: PositionCapabilityRow,
  answer: PositionObjectAccessAnswer,
  labelOf: (name: string) => string,
  everyoneMark: (label: string) => string,
): string[] {
  const via = new Map(answer.permissionSets.map((s) => [s.name, s.via] as const));
  return capability.grantedBy.map((name) => {
    const label = labelOf(name);
    return via.get(name) === 'position' ? label : everyoneMark(label);
  });
}
