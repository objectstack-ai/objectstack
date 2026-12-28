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
 * no map, never a re-derived guess. The map is keyed by the slot's address,
 * which for an expanded slot is the person's id: a person who holds two slots
 * (named outright and also a member of the queue) reads the queue on both.
 *
 * A queue is addressed by (package, name) (ADR-0150 D3): two packages may each
 * ship a queue of the same name, and the step reads the name from its flow's
 * package. The reference keeps the bare name the step wrote, so the open write
 * also records the label of the queue the queue service resolved for the
 * step, and every read serves it as `pending_approver_origin_labels`. A reader
 * never has to pick a queue by the bare name. The recorded label is the
 * authored one; the approvals door overlays the reader's translation of a
 * declared queue's label on it (`localizeRequestLabels`,
 * `reader-locale-labels.ts`).
 */

import type { IOwnershipQueueService } from '@objectstack/spec/contracts';

/** The node-config snapshot key the open write records origins under. */
export const APPROVER_ORIGINS_SNAPSHOT_KEY = '__approverOrigins';

/** The node-config snapshot key the open write records queue origin labels under. */
export const APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY = '__approverOriginLabels';

/**
 * The approver types whose slots are labelled with their origin: the two that
 * expand one machine-named target into its members, so the reference reads as
 * prose on any reader (a declared queue or `sys_queue` row by name, ADR-0142
 * D6; a position catalog item by name).
 */
const ORIGIN_APPROVER_TYPES: ReadonlySet<string> = new Set(['queue', 'position']);

/** The reference an origin is recorded under: the approver's canonical type and its value. */
export function approverOriginRef(type: string, value: unknown): string {
  return `${type}:${String(value)}`;
}

/**
 * The label of the queue `name` resolves to for the step, through the queue
 * service's own resolver (`resolveQueue`) with the step's package
 * (`callerPackageId`) and directory organization — the resolution its members
 * came from. `undefined` when the service has no resolver, the name resolves
 * nowhere, or the read fails: no label is better than another queue's.
 */
export async function resolveQueueOriginLabel(
  source: unknown,
  name: string,
  organizationId: string | null,
  callerPackageId: string | null,
): Promise<string | undefined> {
  const service = source as Partial<Pick<IOwnershipQueueService, 'resolveQueue'>> | null | undefined;
  if (!service || typeof service.resolveQueue !== 'function') return undefined;
  try {
    const queue = await service.resolveQueue(name, organizationId, callerPackageId ? { callerPackageId } : undefined);
    const label = typeof queue?.label === 'string' ? queue.label.trim() : '';
    return label || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Record the label one origin reference resolved to. An unknown label records
 * nothing; two different labels for one reference (two specs naming one bare
 * name that resolved to different queues) record `null`, which is served as no
 * label: ambiguity is reported as absence, never guessed.
 */
export function recordOriginLabel(
  labels: Record<string, string | null> | undefined,
  ref: string,
  label: string | undefined,
): void {
  if (!labels || label === undefined) return;
  if (!(ref in labels)) labels[ref] = label;
  else if (labels[ref] !== label) labels[ref] = null;
}

/**
 * The labels of the references `origins` names, or `undefined` when none has
 * one: the snapshot keeps only what a served origin can read.
 */
export function originLabelsFor(
  labels: Record<string, string | null>,
  origins: Record<string, string[]> | undefined,
): Record<string, string> | undefined {
  if (!origins) return undefined;
  const out: Record<string, string> = {};
  for (const refs of Object.values(origins)) {
    for (const ref of refs) {
      const label = labels[ref];
      if (typeof label === 'string' && label) out[ref] = label;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * `pending_approver_origin_labels` for a served request: the snapshot's label
 * of each reference the served origins name, or `undefined` when none has one.
 */
export function pendingApproverOriginLabelsOf(
  cfg: unknown,
  origins: Record<string, string[]> | undefined,
): Record<string, string> | undefined {
  const stored = (cfg as Record<string, unknown> | null | undefined)?.[APPROVER_ORIGIN_LABELS_SNAPSHOT_KEY];
  if (!origins || !stored || typeof stored !== 'object' || Array.isArray(stored)) return undefined;
  return originLabelsFor(stored as Record<string, string | null>, origins);
}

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
  const ref = approverOriginRef(type, value);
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
