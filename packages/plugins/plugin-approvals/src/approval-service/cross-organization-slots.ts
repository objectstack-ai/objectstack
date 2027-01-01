// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D9, beside ADR-0117 D6] The approver entries of an open step that
 * name ANOTHER organization, and the `position:POSITION` slots they leave.
 *
 * `organization` is retired: no step opens with one any more, and an entry that
 * carries it is refused. This module reads the requests that were opened while
 * it was accepted and are still pending.
 *
 * Such an entry was looked up in the other organization's directory. Where nobody
 * there could take the step it left the address of the position on the slate,
 * and whoever holds that position in the request's own organization may take it.
 * The company of the record says nothing about an entry that never asked this
 * organization's companies, so that slot stays open to every holder however many
 * companies there are.
 *
 * It is known by what the request already stores, so requests opened before are
 * read the same way: the step names the position in an entry with another
 * `organization` (`approvers` or `fallbackApprovers`, an `expression` by the
 * values it answered), and nobody handed the position a slot. Two consequences:
 *
 *  - an entry for the request's own organization that names the same position on
 *    the same step shares the slot: a slate holds one address once, and does not
 *    store which entry left it;
 *  - a slot handed to the position by hand is no entry's. A hand-off to an
 *    address already on the slate is refused, so the two never stand together.
 */

import { positionAddresses } from '../approver-address.js';
import { chunksOf, type ReadRows } from './approver-company-levels.js';
import { HOLDER_PAGE_ROWS } from './approver-directory.js';
import { parseJson } from './parse-json.js';

/** The names an entry gave an organization above its request's own by. */
const ORGANIZATION_SYMBOLS: readonly string[] = ['$root', '$parent'];

/** One approver of an open step: an expression by the values it answered when the step opened. */
export interface StepApprover {
  readonly spec: Record<string, any>;
  /** The position it names; `undefined` for every other approver. */
  readonly position?: string;
  /** The `organization` it is written with; `undefined` where it names none. */
  readonly organization?: string;
  /** Its slots carry the position they came from. */
  readonly recordsOrigin: boolean;
}

function approversOf(approvers: unknown, resolvedFrom: Record<string, unknown>, prefix = ''): StepApprover[] {
  return (Array.isArray(approvers) ? approvers : []).flatMap((spec: any, at): StepApprover[] => {
    if (!spec) return [];
    const group = spec.group != null && String(spec.group) !== '' ? String(spec.group) : `#${at}`;
    const named = typeof spec.organization === 'string' ? spec.organization.trim() : '';
    const organization = named ? { organization: named } : {};
    if (spec.type !== 'expression') {
      const position = spec.type === 'position' && spec.value ? String(spec.value) : undefined;
      return [{ spec: { ...spec, group }, ...(position ? { position } : {}), ...organization, recordsOrigin: true }];
    }
    const values = resolvedFrom[`${prefix}expression#${at}`];
    const type = String(spec.resolveAs ?? 'user');
    return (Array.isArray(values) ? values : []).map((value) => ({
      spec: { type, value: String(value), organization: spec.organization, group: type === 'user' ? group : `${group}:${value}` },
      ...(type === 'position' ? { position: String(value) } : {}), ...organization, recordsOrigin: false,
    }));
  });
}

/** The `approvers` and the `fallbackApprovers` of a request's config snapshot. */
export function stepApproversOf(cfg: any): { approvers: StepApprover[]; fallback: StepApprover[] } {
  const resolvedFrom = cfg?.__resolvedFrom ?? {};
  return {
    approvers: approversOf(cfg?.approvers, resolvedFrom),
    fallback: approversOf(cfg?.fallbackApprovers, resolvedFrom, 'fallback:'),
  };
}

/** Those of `named` that are not `organizationId`: `$root` and `$parent` never are, a slug unless it is its own. */
export async function organizationsElsewhere(
  readRows: ReadRows, organizationId: string, named: readonly string[],
): Promise<ReadonlySet<string>> {
  if (named.every((name) => ORGANIZATION_SYMBOLS.includes(name))) return new Set(named);
  const [own] = await readRows(
    'sys_organization', { id: organizationId }, ['slug'], `the slug of organization '${organizationId}'`, HOLDER_PAGE_ROWS,
  ) ?? [];
  return new Set(named.filter((name) => name !== own?.slug));
}

/**
 * Of `slots`, each a `position:POSITION` slot of a request of `organizationId`,
 * those an entry naming another organization left. Read for a page of requests at
 * once, and nothing is read where no step names another organization.
 */
export async function slotsLeftElsewhere<Slot extends { readonly request: any; readonly position: string }>(
  readRows: ReadRows, organizationId: string, slots: readonly Slot[],
): Promise<ReadonlySet<Slot>> {
  const candidates = slots.flatMap((slot) => {
    const { approvers, fallback } = stepApproversOf(parseJson<any>(slot.request.node_config_json, null));
    const names = [...approvers, ...fallback].flatMap((entry) => (
      entry.position === slot.position && entry.organization ? [entry.organization] : []));
    return names.length ? [{ slot, names }] : [];
  });
  if (!candidates.length) return new Set();
  const elsewhere = await organizationsElsewhere(readRows, organizationId, candidates.flatMap(({ names }) => names));
  const left = candidates.filter(({ names }) => names.some((name) => elsewhere.has(name))).map(({ slot }) => slot);
  const byHand = new Set<string>();
  for (const chunk of chunksOf([...new Set(left.map(({ request }) => String(request.id)))])) {
    const rows = await readRows(
      'sys_approval_action',
      { request_id: { $in: chunk }, action: 'reassign', reassign_to: { $in: [...new Set(left.flatMap(({ position }) => positionAddresses(position)))] } },
      ['request_id', 'reassign_to'], 'the hand-offs to a position', HOLDER_PAGE_ROWS,
    );
    for (const row of rows ?? []) byHand.add(`${row.request_id} ${row.reassign_to}`);
  }
  return new Set(left.filter(({ request, position }) => !positionAddresses(position).some((address) => byHand.has(`${request.id} ${address}`))));
}
