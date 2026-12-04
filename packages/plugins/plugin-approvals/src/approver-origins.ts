// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which queue or position each pending slot was expanded from.
 *
 * A `queue` or `position` approver opens one slot per member it expands to
 * when the step opens, so the slate stores people and nothing else. A reader
 * listing five names cannot tell they stand for one queue. The open write
 * records, per expanded slot, the approver reference the slot came from
 * (`queue:<name>`, `position:<name>`) in the node-config snapshot, and every
 * read of the request serves it as `pending_approver_origins` for the slots
 * still pending.
 *
 * It is the membership at node entry, never re-read: the same open-time answer
 * the slate itself is. A request opened before the snapshot carried it serves
 * no map, never a re-derived guess.
 */

/** The node-config snapshot key the open write records origins under. */
export const APPROVER_ORIGINS_SNAPSHOT_KEY = '__approverOrigins';

/**
 * The approver types whose slots are labelled with their origin: the two that
 * expand one machine-named target into its members, so the reference reads as
 * prose on any reader (a declared queue or `sys_queue` row by name, ADR-0142
 * D6; a position catalog item by name).
 */
const ORIGIN_APPROVER_TYPES: ReadonlySet<string> = new Set(['queue', 'position']);

/**
 * Record that `slot` was expanded from the approver `type`:`value`. A literal
 * slot (an unstaffed position keeps `position:<name>`) already names its
 * origin and records nothing; a slot two approvers expand to carries both, in
 * declaration order, once each.
 */
export function recordApproverOrigin(
  origins: Record<string, string[]> | undefined,
  type: string,
  value: unknown,
  slot: string,
): void {
  if (!origins || !ORIGIN_APPROVER_TYPES.has(type)) return;
  if (!slot || slot.includes(':') || value == null || String(value) === '') return;
  const ref = `${type}:${String(value)}`;
  const refs = (origins[slot] ??= []);
  if (!refs.includes(ref)) refs.push(ref);
}

/**
 * The origins of the slots on `slate`, or `undefined` when none of them has
 * one. A slot taken off the slate before the request opened (the submitter's,
 * an abandoned slate's) is dropped, so the snapshot describes the slate the
 * request opens on.
 */
export function approverOriginsOnSlate(
  origins: Record<string, string[]>,
  slate: readonly string[],
): Record<string, string[]> | undefined {
  const out: Record<string, string[]> = {};
  for (const slot of slate) {
    const refs = origins[slot];
    if (refs?.length) out[slot] = [...refs];
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * `pending_approver_origins` for a served request: the snapshot's origins of
 * the slots still on `pending`, or `undefined` when none has one. A decided or
 * reassigned slot has left the slate, and its origin leaves with it.
 */
export function pendingApproverOriginsOf(
  cfg: unknown,
  pending: readonly string[] | undefined,
): Record<string, string[]> | undefined {
  const stored = (cfg as Record<string, unknown> | null | undefined)?.[APPROVER_ORIGINS_SNAPSHOT_KEY];
  if (!stored || typeof stored !== 'object' || Array.isArray(stored) || !pending?.length) return undefined;
  const out: Record<string, string[]> = {};
  for (const slot of pending) {
    const refs = (stored as Record<string, unknown>)[slot];
    if (!Array.isArray(refs)) continue;
    const kept = refs.filter((r): r is string => typeof r === 'string' && r !== '');
    if (kept.length) out[slot] = kept;
  }
  return Object.keys(out).length ? out : undefined;
}
