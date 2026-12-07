// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40125 — a create's refusal over a name its package already
 * holds, said the one way every create door says it.
 *
 * A create sends its intent (`createOnly`) beside the first-write pin, so the
 * save door refuses `409 METADATA_CONFLICT` when the target package holds a row
 * of the name, published or a pending draft, and writes nothing. For a create
 * that 409 means one thing: the name is taken. It is said in the Studio
 * taken-name sentence (`createTakenSentence`), naming the identifier once and
 * the holder's own label when it has one (`findTakenIdentifier`), never in
 * the door's wire text.
 *
 * {@link RuntimeCreateTaken} is the marker the runtime persistence helpers
 * (`createRuntimeMetadata`, a create through `saveAndPublishRuntimeMetadata`)
 * throw, since they hold no locale; {@link runtimeCreateTakenText} turns it
 * into the sentence where the caller says it.
 */

import type { MetadataClient } from '@object-ui/data-objectstack';
import { errorCodeIs } from '@object-ui/types';

/** Whether `err` is the save door's `409 METADATA_CONFLICT` (read from the envelope, never the sentence). */
export function isCreateConflict(err: unknown): boolean {
  // `status` on the console's metadata client, `httpStatus` on `@objectstack/client`.
  const e = err as { status?: unknown; statusCode?: unknown; httpStatus?: unknown } | null | undefined;
  return (e?.status ?? e?.statusCode ?? e?.httpStatus) === 409 && errorCodeIs(err, 'METADATA_CONFLICT');
}

/** A create refused because its package already holds the name; nothing was written. */
export class RuntimeCreateTaken extends Error {
  readonly type: string;
  readonly itemName: string;
  readonly packageId: string | null;
  /** The save door's refusal. */
  readonly cause: unknown;

  constructor(type: string, itemName: string, packageId: string | null, cause: unknown) {
    super(cause instanceof Error ? cause.message : `${type}/${itemName} is taken.`);
    this.cause = cause;
    this.name = 'RuntimeCreateTaken';
    this.type = type;
    this.itemName = itemName;
    this.packageId = packageId;
  }
}

export function isRuntimeCreateTaken(err: unknown): err is RuntimeCreateTaken {
  return err instanceof RuntimeCreateTaken;
}

/**
 * The taken-name sentence for `type`/`name` in `packageId` (any package when
 * none): the holder's label is read from that package, published or draft;
 * a holder that cannot be read is named by its identifier alone.
 */
export async function createTakenText(
  client: Pick<MetadataClient, 'list' | 'listDrafts'>,
  type: string,
  name: string,
  locale: string,
  packageId?: string | null,
): Promise<string> {
  // Loaded when a refusal is said, never with the persistence seam: the object
  // list route imports that seam and loads no authoring code before it is
  // asked (objectstack#37444).
  const [{ createTakenSentence, findTakenIdentifier }, { translateMetadataType }] = await Promise.all([
    import('./studio-design/StudioPillarKit.js'),
    import('./metadata-admin/i18n.js'),
  ]);
  const held = await findTakenIdentifier(client, type, name, locale, packageId ? { packageId } : {}).catch(() => null);
  return createTakenSentence(type, translateMetadataType(type, locale, type), held ?? { name, label: '' }, locale);
}

/** {@link createTakenText} for a {@link RuntimeCreateTaken}. */
export function runtimeCreateTakenText(
  err: RuntimeCreateTaken,
  client: Pick<MetadataClient, 'list' | 'listDrafts'>,
  locale: string,
): Promise<string> {
  return createTakenText(client, err.type, err.itemName, locale, err.packageId);
}
