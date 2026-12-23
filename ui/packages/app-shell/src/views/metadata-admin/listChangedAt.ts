// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The metadata list's 「修改时间」 (objectstack#36898, epic objectstack#36890
 * decision 2): when each listed item last changed, read off the list answer's
 * `changedAt` sibling (`GetMetaItemsResponseSchema.changedAt`, keyed by the
 * item's name, objectstack#36894).
 *
 * Only an item served from a stored row has a time. A code-shipped item has
 * none and its cell is empty — never an error, never a stand-in such as the
 * read time — and it sorts after every item that has one, whichever way the
 * list sorts.
 */

import * as React from 'react';
import { formatDateTimeCompactParts, getDisplayTimeZone, subscribeDisplayTimeZone } from '@object-ui/core';
import type { MetadataClient, MetadataListOptions } from '@object-ui/data-objectstack';

/** The instant `iso` names, in ms; `null` for none or one that does not parse. */
export function changedAtTime(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The `changed` sort's comparison: older first for `asc`, newer first for
 * `desc`; a missing time after any present one in both directions. `0` for
 * equal times or two missing ones (the caller breaks the tie).
 */
export function compareChangedAt(a: string | undefined, b: string | undefined, dir: 'asc' | 'desc'): number {
  const ta = changedAtTime(a);
  const tb = changedAtTime(b);
  if (ta === null || tb === null) return ta === tb ? 0 : ta === null ? 1 : -1;
  return dir === 'desc' ? tb - ta : ta - tb;
}

/** The texts already drawn in one locale and zone: a list asks for every item's on every render. */
let drawn = { face: '', texts: new Map<string, string | null>() };

/**
 * The cell's text for `iso` in `locale`, on the face a `datetime` cell draws:
 * to the minute, in the workspace's zone (objectstack#42972). `null` for no
 * time.
 */
export function formatChangedAt(iso: string | undefined, locale: string): string | null {
  if (!iso) return null;
  const face = `${locale} ${getDisplayTimeZone() ?? ''}`;
  if (drawn.face !== face) drawn = { face, texts: new Map() };
  let text = drawn.texts.get(iso);
  if (text === undefined) {
    const parts = formatDateTimeCompactParts(iso, { locale });
    text = parts && `${parts.date} ${parts.time}`;
    drawn.texts.set(iso, text);
  }
  return text;
}

/**
 * The `changedAt` map of `type`'s list, read with the same request the list
 * page's items come from (`listResponse` and `list` share one in-flight GET).
 * `null` while unread; empty when the read fails or the server serves no
 * times — every cell is then empty, which is what an unknown time draws. The
 * caller is also drawn again when the display zone changes, because
 * {@link formatChangedAt} reads it and the list may be on screen before the
 * workspace's zone has arrived.
 */
export function useListChangedAt(
  client: MetadataClient,
  type: string,
  options: MetadataListOptions | undefined,
  refreshKey: unknown,
): Readonly<Record<string, string>> | null {
  const [read, setRead] = React.useState<{ type: string; changedAt: Record<string, string> } | null>(null);
  React.useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone);
  const include = options?.include;
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const answer = await client.listResponse(type, include ? { include } : undefined);
        if (!cancelled) setRead({ type, changedAt: answer.changedAt ?? {} });
      } catch {
        if (!cancelled) setRead({ type, changedAt: {} });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, type, include, refreshKey]);
  return read?.type === type ? read.changedAt : null;
}
