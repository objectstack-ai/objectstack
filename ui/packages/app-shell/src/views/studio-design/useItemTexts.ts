// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43802 — the reads and the write behind `itemTextBuffer.ts` for
 * Studio's Customize editor: which language a typed name counts in, the texts
 * readers of that language see, and the `translation` item in the
 * customization package that a typed one is saved to
 * (`NAME_TYPE_LOCALE`, the item the running app's design mode writes too).
 *
 * The editor saves drafts, published with the package's or on the item's own
 * page (`StudioItemDraftStrip.tsx`), so the translation is a draft beside the
 * item's own and goes live with it. It is
 * saved through the editor's own save guard: a draft somebody else changed
 * meanwhile is asked about, never overwritten.
 */

import * as React from 'react';
import { extractDraftBody, type MetadataClient } from '@object-ui/data-objectstack';
import { useObjectTranslation } from '@object-ui/i18n';
import { fetchDeploymentLocales, labelLanguageOf } from '../../layout/designModeMenuSave.js';
import { languageName } from '../metadata-admin/inspectors/fieldDisplayTranslation.js';
import { loadDraftPinSchemas, readDraftForSave, type DraftSaveGuard } from '../metadata-admin/DraftConflictDialog.js';
import { storedTranslation, translationItemName } from '../metadata-admin/translationItemWrite.js';
import { tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';
import { isRecord, isTextItemType, translationNodePath, withTextEdits, type TextPath } from '../itemTextSlots.js';
import {
  NO_ITEM_TEXTS,
  editShownItem,
  editStoredItem,
  readItemTexts,
  shownItem,
  type ItemTextState,
} from './itemTextBuffer.js';
import { publishedPinOfLayers } from './studioSaveBar.js';

type ItemBody = Record<string, unknown>;

/** The pin a draft save of the translation item sends. */
type Pin = Parameters<DraftSaveGuard['recordRead']>[3];

/** One item's texts as read for the editor, or `null` where a name is stored as typed. */
export interface LoadedItemTexts {
  readonly state: ItemTextState;
  /** The session's language the texts were read in. */
  readonly language: string;
  /** The deployment's code for it, and whether it is the source language. */
  readonly locale: string;
  readonly source: boolean;
  /** The translation item the edits go to: its name, its body as read, and where the item's texts stand in it. */
  readonly item: { readonly name: string; readonly body: ItemBody; readonly node: TextPath };
  /** Whether a draft of it is pending. */
  readonly drafted: boolean;
  /** The package its draft was last read or saved in, and the pin of the read. */
  readonly at: string | null;
  readonly pin: Pin;
  /** The pin of its published version there. */
  readonly publishedPin: Pin;
}

/** The value at `path` in `doc`, or `undefined`. */
function at(doc: ItemBody, path: TextPath): unknown {
  return path.reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), doc);
}

/**
 * Read the texts of an installed app's item in `language`. `stored` is the
 * document the editor opens, `published` the one the server translates (the
 * layered read's). A served read that fails leaves the stored texts shown: a
 * name typed then is still this language's translation. A failed read of the
 * translation's own draft throws: a save built on it could drop texts.
 */
export async function loadItemTexts(
  client: Pick<MetadataClient, 'get' | 'getDraft' | 'layered'>,
  item: {
    readonly type: string;
    readonly name: string;
    readonly packageId: string;
    readonly pair: string | null;
    readonly language: string;
    readonly stored: ItemBody;
    readonly published: ItemBody | null;
  },
): Promise<LoadedItemTexts | null> {
  const { type, name, packageId, pair, language, stored } = item;
  const node = isTextItemType(type) ? translationNodePath(type, name, stored) : null;
  if (!node) return null;
  const { locale, source } = labelLanguageOf(language, await fetchDeploymentLocales());
  const itemName = translationItemName(name, type, locale);
  const [served, draft, layers] = await Promise.all([
    client.get<ItemBody>(type, name, { packageId }).catch(() => null),
    pair ? readDraftForSave<ItemBody>(client, 'translation', itemName, pair) : null,
    // No translation item of that name is the common answer, and a 404 there.
    pair
      ? client.layered('translation', itemName, { packageId: pair }).catch((error: unknown) => {
          if ((error as { status?: unknown } | null)?.status === 404) return null;
          throw error;
        })
      : null,
  ]);
  if (draft && 'refused' in draft) throw draft.refused;
  if (draft && 'failed' in draft) throw draft.failed;
  const pending = draft ? extractDraftBody(draft.answer) : null;
  const body = pending ?? storedTranslation(layers);
  return {
    state: readItemTexts(type, { stored, published: item.published, served, own: at(body, node) }),
    language,
    locale,
    source,
    item: { name: itemName, body, node },
    drafted: !!pending,
    at: pair,
    pin: draft?.pin ?? null,
    publishedPin: layers ? publishedPinOfLayers(await loadDraftPinSchemas(), layers) : pair ? { ifNoneMatch: '*' } : null,
  };
}

/** What the editor asks of an open item's texts. */
export interface ItemTexts {
  /** Install what {@link loadItemTexts} read for the document installed with it. */
  readonly install: (loaded: LoadedItemTexts | null) => void;
  /** The document its panes draw: the stored one with this language's texts in place. */
  readonly shown: ItemBody;
  /** An edit of {@link shown} by the settings or the canvas, answered as the document to store. */
  readonly patch: (patch: ItemBody) => ItemBody;
  /** An edit of the stored document itself (the Source tab). */
  readonly replace: (next: ItemBody) => ItemBody;
  /** The names changed and not saved yet: part of the autosave's snapshot. */
  readonly unsaved: ReadonlyArray<readonly [string, string | null]>;
  /** Save them as a draft in `pair`. The item's name when one was written, `null` when nothing was, `'reloaded'` when the author chose the saved version. */
  readonly save: (pair: string) => Promise<{ readonly name: string } | 'reloaded' | null>;
  /** The translation item whose draft is pending, or `null`. */
  readonly pending: () => { readonly type: 'translation'; readonly name: string } | null;
  /** That draft went live. */
  readonly published: () => void;
  /** The line saying in which language a typed name shows, or `null` where it changes the text itself. */
  readonly note: string | null;
}

/** The texts of the document `stored`, for the editor that holds it. */
export function useItemTexts(options: {
  readonly type: string;
  readonly stored: ItemBody;
  readonly guard: Pick<DraftSaveGuard, 'save' | 'recordRead' | 'recordPublished'>;
  readonly locale: SupportedLocale;
}): ItemTexts {
  const { type, stored, guard, locale } = options;
  const { language } = useObjectTranslation();
  const [loaded, setLoaded] = React.useState<LoadedItemTexts | null>(null);
  // The buffer as last edited: two edits can arrive before a render commits the first.
  const now = React.useRef({ stored, loaded });
  React.useLayoutEffect(() => {
    now.current = { stored, loaded };
  });

  const take = React.useCallback((next: { stored: ItemBody; texts: ItemTextState }): ItemBody => {
    const was = now.current.loaded;
    const held = was && next.texts !== was.state ? { ...was, state: next.texts } : was;
    now.current = { stored: next.stored, loaded: held };
    if (held !== was) setLoaded(held);
    return next.stored;
  }, []);
  const patch = React.useCallback(
    (change: ItemBody): ItemBody => {
      const { stored: doc, loaded: held } = now.current;
      const texts = held?.state ?? NO_ITEM_TEXTS;
      const next = { ...shownItem(type, doc, texts), ...change };
      return take(held ? editShownItem(type, { stored: doc, texts }, next, { translated: !held.source }) : { stored: next, texts });
    },
    [take, type],
  );
  const replace = React.useCallback(
    (next: ItemBody): ItemBody => {
      const { stored: doc, loaded: held } = now.current;
      return take(editStoredItem(type, { stored: doc, texts: held?.state ?? NO_ITEM_TEXTS }, next));
    },
    [take, type],
  );

  const { save: saveDraft, recordRead, recordPublished } = guard;
  const save = React.useCallback<ItemTexts['save']>(
    async (pair) => {
      const held = now.current.loaded;
      if (!held || held.state.edits.size === 0) return null;
      const { name, body, node } = held.item;
      const sent = held.state.edits;
      const next = withTextEdits(body, node, [...sent.values()].map(({ path, text }) => [path, text] as const));
      if (next) {
        // Read before the customization package was listed: it is taken to hold no draft of the item.
        if (held.at !== pair) {
          recordRead('translation', name, pair, { ifNoneMatch: '*' });
          recordPublished('translation', name, pair, { ifNoneMatch: '*' });
        }
        const outcome = await saveDraft(
          'translation',
          name,
          { ...next, name, locale: held.locale },
          { mode: 'draft', packageId: pair, surface: 'studio' },
        );
        if (outcome === 'reloaded') return 'reloaded';
      }
      const latest = now.current.loaded;
      // Another item was opened, or this one read again, while the save was under way.
      if (!latest || latest.item !== held.item) return next ? { name } : null;
      const left = new Map(latest.state.edits);
      for (const [key, edit] of sent) if (left.get(key) === edit) left.delete(key);
      const settled: LoadedItemTexts = {
        ...latest,
        state: { ...latest.state, own: new Set([...latest.state.own, ...sent.keys()]), edits: left },
        item: { ...latest.item, body: next ?? body },
        ...(next ? { drafted: true, at: pair } : {}),
      };
      now.current = { ...now.current, loaded: settled };
      setLoaded(settled);
      return next ? { name } : null;
    },
    [recordPublished, recordRead, saveDraft],
  );
  const pending = React.useCallback<ItemTexts['pending']>(() => {
    const held = now.current.loaded;
    return held?.drafted ? { type: 'translation', name: held.item.name } : null;
  }, []);
  const published = React.useCallback(() => {
    const held = now.current.loaded;
    if (!held) return;
    const live = { ...held, drafted: false };
    now.current = { ...now.current, loaded: live };
    setLoaded(live);
  }, []);

  const install = React.useCallback(
    (next: LoadedItemTexts | null) => {
      if (next?.at) {
        recordRead('translation', next.item.name, next.at, next.pin);
        recordPublished('translation', next.item.name, next.at, next.publishedPin);
      }
      setLoaded(next);
    },
    [recordPublished, recordRead],
  );

  const state = loaded?.state;
  return {
    install,
    shown: React.useMemo(() => shownItem(type, stored, state ?? NO_ITEM_TEXTS), [state, stored, type]),
    patch,
    replace,
    unsaved: React.useMemo(() => [...(state?.edits ?? [])].map(([key, { text }]) => [key, text] as const), [state]),
    save,
    pending,
    published,
    note:
      loaded && (!loaded.source || loaded.state.shown.size > 0)
        ? tFormat('designer.field.translatedIn', locale, { language: languageName(loaded.locale, language ?? loaded.language) })
        : null,
  };
}
