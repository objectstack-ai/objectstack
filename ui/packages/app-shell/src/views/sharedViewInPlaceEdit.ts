// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45521 — a shared list view that an installed app brought is
 * changed for everyone from the list, under the design mode, as a dashboard
 * and a report are (the maintainer, 2026-12-25: stored as the customer's own
 * customization, the installed package left as it is).
 *
 * The view on screen is the SERVED one: its name and its bulk actions are in
 * the reader's language, and the list draws columns into a view that declares
 * none. So a change made on the list is never stored as the screen holds it.
 * What is stored is the view as its author wrote it with the parts the edit
 * changed ({@link sharedViewBody}), and an administrator who adds a column in
 * Chinese leaves the view's name as every other reader has it. The same body
 * is stored for a view of the workspace's own package.
 *
 * @module
 */

import { LIST_VIEW_DECLARED_KEYS } from '@objectstack/spec/browser-safe';
import {
  ensureInPlaceSaveTarget,
  inPlaceSaveBody,
  saveInPlace,
  type InPlaceSaveTargetDoors,
  type RuntimePersistCtx,
  type SaveAndPublishOutcome,
} from './runtime-metadata-persistence.js';
import { inPlacePinFor } from './inPlacePublishPin.js';
import { isSameOptionsValue } from './objectViewOptions.js';
import { buildViewConfigSaveBody } from './objectViewTabs.js';
import type { WritableInPlaceEditTarget } from './inPlaceItemOpening.js';
import type { DraftPin } from './metadata-admin/draftVersionGuard.js';

/** What a shared view's change is stored over, as read when the view was selected. */
export interface SharedViewSource {
  /** The published row the commit's publish is pinned to (objectstack#39372); `null`, unpinned. */
  readonly pin: DraftPin | null;
  /** The view as its author wrote it, as it was read. */
  readonly stored: Record<string, unknown>;
  /** {@link stored} with the changes staged so far. */
  readonly body: Record<string, unknown>;
  /** Where the commit writes, for a view of a read-only package: its customization. Absent, the view is saved where it lives. */
  readonly target?: WritableInPlaceEditTarget;
}

/** The parts of a list view an edit of it can change: its name, and what the spec's list view declares but the object it is bound to. */
const EDITED_KEYS: readonly string[] = ['label', ...LIST_VIEW_DECLARED_KEYS.filter((key) => key !== 'label' && key !== 'data')];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An absent part and an empty list say the same. */
const isEmpty = (value: unknown): boolean => value === undefined || (Array.isArray(value) && value.length === 0);

/** `part` of a view without what says nothing: an absent key, an empty list. */
const said = (part: unknown): unknown =>
  isRecord(part)
    ? Object.fromEntries(Object.entries(part).filter(([, value]) => !isEmpty(value)).map(([key, value]) => [key, said(value)]))
    : part;

/** Whether two bodies declare the same view: an edit taken back can leave an empty list where the author wrote nothing. */
export function sameStoredView(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return isSameOptionsValue(said(a), said(b));
}

/**
 * `body`, the stored view, with the parts that differ between the view as
 * `shown` and as `edited` taken from `edited`: a part the edit removed is
 * removed, and every other part stays as the author wrote it.
 */
export function sharedViewBody(
  objectName: string | undefined,
  body: Record<string, unknown>,
  shown: Record<string, unknown>,
  edited: Record<string, unknown>,
): Record<string, unknown> {
  const changed = EDITED_KEYS.filter(
    (key) => !isSameOptionsValue(shown[key], edited[key]) && !(isEmpty(shown[key]) && isEmpty(edited[key])),
  );
  if (changed.length === 0) return body;
  if (!isRecord(body.config)) {
    // A view stored flat, from before the envelope (objectui#10210), is written as one.
    const flat: Record<string, unknown> = { ...body, id: edited.id };
    for (const key of changed) flat[key] = edited[key];
    const envelope: Record<string, unknown> = { ...buildViewConfigSaveBody(objectName, flat) };
    // What the stored view says of itself, which the envelope of a new view has no place for.
    for (const key of ['overrides', 'order', 'scope']) if (body[key] !== undefined) envelope[key] = body[key];
    return envelope;
  }
  const next: Record<string, unknown> = { ...body };
  const config: Record<string, unknown> = { ...body.config };
  for (const key of changed) {
    // A text the item itself holds (its name, its description) is changed there.
    const holder = key === 'label' || (key in next && !(key in config)) ? next : config;
    if (edited[key] === undefined) delete holder[key];
    else holder[key] = edited[key];
    if (key === 'label' && 'label' in config) config.label = edited.label;
  }
  next.config = config;
  return next;
}

/**
 * Save the shared view `viewId` for everyone: written over `source` and
 * published in the same act. A view of a read-only package goes to that
 * package's customization, asked of its ensure door (which creates it on first
 * use), its body declaring the override of its base; any other view is saved
 * where it lives, with what went live since it was read put in (ADR-0171 D5,
 * `ctx.cameIn`). Throws `noVersion` when there is no version to declare the
 * override at, and the door's refusal as it came.
 */
export async function saveSharedView(
  viewId: string,
  source: SharedViewSource,
  ctx: RuntimePersistCtx,
  options: { noVersion: string; doors?: InPlaceSaveTargetDoors },
): Promise<SaveAndPublishOutcome> {
  const edited: WritableInPlaceEditTarget = source.target ?? { kind: 'unbound' };
  const body = await inPlaceSaveBody(source.body, edited);
  if (!body) throw new Error(options.noVersion);
  const target = await ensureInPlaceSaveTarget(edited, options.doors);
  return saveInPlace('view', viewId, body, target, {
    ...ctx,
    publishPin: inPlacePinFor(edited, target, source.pin),
    // A view stored flat is written as an envelope: nothing of the two can be put together.
    madeOn: isRecord(source.stored.config) ? source.stored : null,
  });
}
