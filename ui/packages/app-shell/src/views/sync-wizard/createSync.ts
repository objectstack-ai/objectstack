// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Create a sync: save its four items as drafts and publish the package
 * (objectstack#32064). The publish takes every draft of the package, so nothing
 * is written while it holds somebody else's.
 *
 * Whatever stops it before the publish took effect, the drafts this attempt
 * wrote are taken back, each pinned to the version its save answered. A second
 * try then starts clean instead of finding its own names taken, and closing the
 * wizard leaves nothing behind.
 */

import type { MetadataClient } from '@object-ui/data-objectstack';

import { draftReceiptVersion, isDraftVersionConflict } from '../metadata-admin/draftVersionGuard.js';
import { findTakenIdentifier } from '../studio-design/StudioPillarKit.js';
import type { SyncItem } from './syncWizardModel.js';

export type CreateSyncClient = Pick<MetadataClient, 'save' | 'reset' | 'list' | 'listDrafts' | 'publishPackageDrafts'>;

/** Why nothing was created. */
export type CreateSyncRefusal =
  /** The package holds other unpublished changes, which the publish would take along. */
  | { kind: 'drafts'; count: number }
  /** An item of the name exists; `label` is the holder's. */
  | { kind: 'taken'; name: string; label: string }
  /** One of the four items was refused, at `path` of it where the server says. */
  | { kind: 'item'; type: string; path: string; error: unknown }
  /** An unpublished change somebody else saved in between was refused, and the publish takes all or none. */
  | { kind: 'other'; type: string; name: string; error: unknown };

type Failed = { type: string; name: string; error: string; code?: string; issues?: Array<{ path?: string | Array<string | number>; message?: string }> };

export async function createSync(
  client: CreateSyncClient,
  packageId: string,
  objectName: string,
  items: readonly SyncItem[],
  locale: string,
): Promise<{ ok: true; served: boolean } | { ok: false; refusal: CreateSyncRefusal }> {
  const { length: count } = await client.listDrafts({ packageId });
  if (count > 0) return { ok: false, refusal: { kind: 'drafts', count } };
  const held = await findTakenIdentifier(client, 'object', objectName, locale);
  if (held) return { ok: false, refusal: { kind: 'taken', ...held } };

  const written: Array<{ type: string; name: string; version?: string }> = [];
  const takeBack = async (refusal: CreateSyncRefusal) => {
    // Best effort, last first: a draft that cannot be taken back is one the next try reports as taken.
    for (const { type, name, version } of written.reverse()) {
      await client.reset(type, name, { state: 'draft', packageId, ...(version ? { ifMatch: version } : {}) }).catch(() => undefined);
    }
    return { ok: false as const, refusal };
  };

  for (const { type, item } of items) {
    try {
      const receipt = await client.save(type, item.name, item, { mode: 'draft', packageId, ifNoneMatch: '*', createOnly: true, surface: 'studio' });
      written.push({ type, name: item.name, version: draftReceiptVersion(receipt) });
    } catch (error) {
      return takeBack(isDraftVersionConflict(error) ? { kind: 'taken', name: item.name, label: item.name } : { kind: 'item', type, path: '', error });
    }
  }

  try {
    const { failed, outcome } = await client.publishPackageDrafts(packageId);
    // The publish is one unit: the items that only went down with the refused one say `BATCH_ABORTED`.
    const cause = (failed as Failed[] | undefined)?.find((f) => f.code !== 'BATCH_ABORTED') ?? (failed as Failed[] | undefined)?.[0];
    // `published_unregistered`: live in the store, and an object of it is not served yet, so no copy can start.
    if (!cause) return { ok: true, served: outcome !== 'published_unregistered' };
    const issue = cause.issues?.[0];
    const error = new Error(issue?.message ?? cause.error);
    const own = items.some(({ type, item }) => type === cause.type && item.name === cause.name);
    return takeBack(own
      ? { kind: 'item', type: cause.type, path: Array.isArray(issue?.path) ? issue.path.join('.') : issue?.path ?? '', error }
      : { kind: 'other', type: cause.type, name: cause.name, error });
  } catch (error) {
    const refused = await takeBack({ kind: 'item', type: 'job', path: '', error });
    // The answer can be lost after the publish landed. What is published then is no draft, so it was not taken back.
    // One that could not be taken back is still a draft, and the object list shows those too under draft preview.
    const landed = await Promise.all([client.list<{ name?: string }>('object', { packageId }), client.listDrafts({ packageId })])
      .then(([objects, drafts]) => [objects, drafts].map((rows) => rows.some((row) => row.name === objectName)))
      .then(([listed, draft]) => listed && !draft, () => false);
    return landed ? { ok: true, served: true } : refused;
  }
}
