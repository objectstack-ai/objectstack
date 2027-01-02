// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47973 — the name and description of a permission set or a
 * position where its package stores a translation of them too, as an app
 * installed as an editable copy does in every language. They are shown and
 * edited as every other item's are (`../../ownItemTexts.ts`), with one
 * difference: the Access pages save a DRAFT, so the translation is one too.
 *
 *  - It is published with the package, as the set is.
 *  - It is read with the package's drafts laid over what is published, and
 *    written onto the draft that is pending: a copy keeps a whole language in
 *    one item, which may hold the draft names of other sets.
 *  - Discarding the set's draft puts its own texts back to the published
 *    ones in every language, and drops a translation draft that then holds
 *    nothing else.
 */

import * as React from 'react';
import type { MetadataClient } from '@object-ui/data-objectstack';
import { definitionsDiffer } from '../../setup/permission-sets/permissionSetsModel.js';
import { isDraftVersionConflict, readDraftForSave, settleDraftRead } from '../../metadata-admin/draftVersionGuard.js';
import { storedTranslation, translationBody, type TranslationItemWrite } from '../../metadata-admin/translationItemWrite.js';
import { isRecord, type TextPath } from '../../itemTextSlots.js';
import {
  NO_PENDING_TEXTS,
  eachHeldWrite,
  heldTextNode,
  holdsTexts,
  readHeldTexts,
  shownHeld,
  useHeldEdits,
  useHeldTextNote,
  type HeldTexts,
  type PendingTexts,
} from '../../ownItemTexts.js';
import { useMetadataLocale } from '../../metadata-admin/i18n.js';
import type { StudioAccessItem } from './useStudioAccessSets.js';
import type { StudioAccessType } from './studioAccessWrites.js';

type Client = Pick<MetadataClient, 'list' | 'listDrafts' | 'getDraft' | 'layered' | 'save' | 'reset'>;
type ItemDocument = Record<string, unknown>;

const TYPE = 'translation';

/** A served draft's body, or `null` for none. */
function draftBody(answer: unknown): ItemDocument | null {
  const body = isRecord(answer) && 'item' in answer ? answer.item : answer;
  return isRecord(body) ? translationBody(body) : null;
}

/** The names of the translation items of `packageId` with a draft pending. */
async function draftedNames(client: Pick<Client, 'listDrafts'>, packageId: string): Promise<string[]> {
  const rows: unknown = await client.listDrafts({ packageId, type: TYPE });
  return (Array.isArray(rows) ? rows : []).flatMap((row) => (isRecord(row) && typeof row.name === 'string' ? [row.name] : []));
}

/** `client` whose translation list is the package's with its drafts laid over it. */
export function overTranslationDrafts(client: Pick<Client, 'list' | 'listDrafts' | 'getDraft'>): Pick<MetadataClient, 'list'> {
  const list = async (type: string, options: { packageId?: string } = {}) => {
    const rows = await client.list<ItemDocument>(type, options);
    const { packageId } = options;
    if (type !== TYPE || !packageId) return rows;
    const byName = new Map(rows.map((row) => [row.name, row]));
    for (const name of await draftedNames(client, packageId)) {
      const body = draftBody(await client.getDraft(TYPE, name, { packageId }));
      if (body) byName.set(name, { ...body, name });
    }
    return [...byName.values()];
  };
  return { list: list as MetadataClient['list'] };
}

/**
 * Change a translation item's draft at `packageId`, made from the published
 * item where none is pending. `change` is given both and answers the next
 * body, `'discard'`, or `null` to leave it. The write is pinned to what was
 * read: one that another write got ahead of is made again over that write.
 */
async function changeTranslationDraft(
  client: Client,
  packageId: string,
  item: { readonly name: string; readonly locale?: string },
  change: (draft: ItemDocument | null, published: ItemDocument) => ItemDocument | 'discard' | null,
  retry = true,
): Promise<void> {
  const { name, locale } = item;
  const [layers, draft] = await Promise.all([
    client.layered(TYPE, name, { packageId }),
    readDraftForSave(client, TYPE, name, packageId),
  ]);
  if (draft.refused) throw draft.refused;
  const settled = settleDraftRead(draft, layers, true);
  if (!settled) throw draft.failed;
  const { pin } = settled;
  const next = change(draftBody(settled.answer), storedTranslation(layers));
  if (next === null) return;
  const ifMatch = pin && 'ifMatch' in pin ? { ifMatch: pin.ifMatch } : {};
  try {
    if (next === 'discard') await client.reset(TYPE, name, { state: 'draft', packageId, ...ifMatch });
    else {
      await client.save(TYPE, name, { ...next, name, ...(locale ? { locale } : {}) }, {
        mode: 'draft',
        packageId,
        surface: 'studio',
        ...ifMatch,
        ...(pin && 'ifNoneMatch' in pin ? { ifNoneMatch: pin.ifNoneMatch } : {}),
      });
    }
  } catch (err) {
    if (!retry || !isDraftVersionConflict(err)) throw err;
    await changeTranslationDraft(client, packageId, item, change, false);
  }
}

/** Save `pending` as drafts: each text in the item that holds it. */
export async function draftHeldTexts(client: Client, held: HeldTexts, pending: PendingTexts): Promise<void> {
  const { packageId } = held;
  await eachHeldWrite(overTranslationDrafts(client), packageId, held, pending, ({ name, locale, apply }: TranslationItemWrite) =>
    changeTranslationDraft(client, packageId, { name, locale }, (draft, published) => apply(draft ?? published)),
  );
}

/** `doc` with what `from` holds at `node` in place of its own; the records that leaves empty go. */
function withNodeOf(doc: ItemDocument, from: unknown, [key, ...rest]: TextPath): ItemDocument {
  const theirs = isRecord(from) ? from[key!] : undefined;
  const mine = doc[key!];
  const next = rest.length === 0 ? theirs : withNodeOf(isRecord(mine) ? mine : {}, theirs, rest);
  if (next !== undefined && (theirs !== undefined || !isRecord(next) || Object.keys(next).length > 0)) return { ...doc, [key!]: next };
  const { [key!]: _own, ...others } = doc;
  return others;
}

const isEmptyItem = (doc: ItemDocument): boolean => Object.keys(doc).every((key) => key === 'name' || key === 'locale');

/** Put the item's texts back to the published ones in every translation draft of the package. */
export async function discardDraftedTexts(client: Client, type: StudioAccessType, name: string, packageId: string): Promise<void> {
  const node = heldTextNode(type, name, {})!;
  for (const item of await draftedNames(client, packageId)) {
    await changeTranslationDraft(client, packageId, { name: item }, (draft, published) => {
      if (!draft) return null;
      const next = withNodeOf(draft, published, node);
      if (!definitionsDiffer(next, draft)) return null;
      const { name: _name, locale: _locale, ...left } = next;
      const { name: _was, locale: _in, ...stored } = published;
      return isEmptyItem(next) || !definitionsDiffer(left, stored) ? 'discard' : next;
    });
  }
}

/**
 * `items` with the name and description that readers of `language` are served
 * once the drafts are published: a draft's body is the item as stored, which
 * its translation may cover. Only a drafted item is given one; the published
 * ones are served translated.
 */
export async function withDraftedTexts(
  client: Pick<Client, 'list' | 'listDrafts' | 'getDraft'>,
  type: StudioAccessType,
  packageId: string,
  language: string,
  items: readonly StudioAccessItem[],
): Promise<StudioAccessItem[]> {
  if (!items.some((item) => item.draft)) return [...items];
  const rows = await overTranslationDrafts(client).list<ItemDocument>(TYPE, { packageId });
  const read = { list: async () => rows };
  return Promise.all(
    items.map(async (item) => {
      if (!item.draft) return item;
      const { name, body } = item;
      const held = await readHeldTexts(read, { type, name, packageId, language, doc: body });
      if (!held) return item;
      const { label, description } = shownHeld({ doc: body, pending: NO_PENDING_TEXTS }, held);
      return { ...item, text: { label, description } };
    }),
  );
}

/**
 * The name and description an Access page edits of the item it holds, drafts
 * included; `packageId` is `null` for a page that may not write.
 */
export function useAccessTexts(options: {
  readonly client: MetadataClient;
  readonly type: StudioAccessType;
  readonly name: string;
  readonly packageId: string | null;
  readonly doc: ItemDocument;
  /** Counts the reads the page installed: each starts with nothing pending. */
  readonly reads: number;
}): ReturnType<typeof useHeldEdits> & {
  /** The line over the boxes: the language they are in, where that is not the item's own text. */
  readonly note: string | null;
  /** Whether the boxes take no name: the stored translations are not read. The rest of the page can be edited. */
  readonly closed: boolean;
} {
  const { client, doc, reads } = options;
  const over = React.useMemo(() => overTranslationDrafts(client), [client]);
  const texts = useHeldEdits({ ...options, client: over, generation: reads });
  const note = useHeldTextNote(holdsTexts(doc, texts.held), texts.held, useMetadataLocale());
  return {
    ...texts,
    note,
    closed: texts.reading || !!texts.unread,
  };
}
