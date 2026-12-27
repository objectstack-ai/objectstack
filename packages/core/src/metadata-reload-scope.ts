// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which `metadata:reloaded` consumers a reload concerns.
 *
 * The event is awaited: a publish answers after its last subscriber. A
 * subscriber that reads its own metadata type again from the store pays network
 * round trips on a remote database, and most publishes are of a type it never
 * reads. The payload already names what changed (`changed: ['type/name', ...]`),
 * so such a subscriber asks {@link reloadChangesOnlyDisplayMetadata} first.
 *
 * The rule skips on proof and runs on doubt. A type is on the list only when
 * nothing a caller of this function reads depends on it, so a metadata type
 * nobody judged yet runs every consumer.
 */

/**
 * The metadata types that only describe what a screen shows, in the canonical
 * singular spelling the publish doors announce. Closed: a type joins when every
 * caller of {@link reloadChangesOnlyDisplayMetadata} was read and none of them
 * reads that type.
 *
 * Deliberately absent: `app` (a package installed, removed or switched on or off
 * is announced as `app/ID`, and moves every type the package holds), `object`,
 * `object_extension` and `action`, and every type a caller synchronises
 * (`flow`, `connector`, `translation`, `hook`).
 *
 * @internal Public only because a test of a caller in another package walks it.
 * "Every caller was read" holds for the callers in this repository alone: a
 * plugin's own subscriber asks {@link reloadChangesOnlyDisplayMetadata} only
 * when it reads none of these types.
 */
export const DISPLAY_METADATA_TYPES: ReadonlySet<string> = new Set([
  'dashboard',
  'dataset',
  'form',
  'page',
  'report',
  'view',
]);

/**
 * Whether a `metadata:reloaded` payload names display metadata and nothing else,
 * so that a consumer which reads no {@link DISPLAY_METADATA_TYPES} type may skip
 * the reload.
 *
 * `false`, which means "run", for everything that is not proven: a payload with
 * no `changed` list or an empty one, one that carries `metadata` (an artifact
 * reload, whose collections a consumer may read whatever `changed` says), and
 * one with any entry that is not `type/name` of a listed type.
 */
export function reloadChangesOnlyDisplayMetadata(payload: unknown): boolean {
  if (payload === null || typeof payload !== 'object') return false;
  const { changed, metadata } = payload as { changed?: unknown; metadata?: unknown };
  if (metadata !== undefined && metadata !== null) return false;
  if (!Array.isArray(changed) || changed.length === 0) return false;
  return changed.every((entry) => {
    if (typeof entry !== 'string') return false;
    const slash = entry.indexOf('/');
    return slash > 0 && slash < entry.length - 1 && DISPLAY_METADATA_TYPES.has(entry.slice(0, slash));
  });
}
