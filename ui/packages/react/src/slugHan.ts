/**
 * slugHan — the one step every create door takes to turn a display name into
 * a machine name: {@link slugify}, with Chinese romanised first by
 * {@link romanizeHan}.
 *
 * HOME: `@object-ui/react` (ruling Q1 = A on objectstack#39156). Two kinds of
 * door derive an identifier from a label: Studio's metadata create doors
 * (app-shell) and the record create forms that honour a field's
 * `suggestFrom` declaration (plugin-form). Both depend on this package and
 * neither may depend on the other, so the Console's one entry to it is here;
 * app-shell's `romanizeHan.ts` and `createDerive.ts` re-export it. ⛔ No
 * second copy anywhere: two slugs would derive two names from one label.
 *
 * ## The rule itself is shared with the server
 *
 * `slugify` and the romanising step live in `@objectstack/types/slug-han`,
 * because an external table's draft names its fields by the same rule on the
 * server. Its header says what the two do and why. What is here is the
 * Console's half: when the dictionary loads, and how a door hears that it has.
 *
 * ⛔ Never an opaque generated name such as `field_3`: these identifiers are
 * written into formulas and APIs, so a person and an AI must be able to read
 * them. The derived name is a suggestion; every door keeps it editable.
 *
 * ## Why the dictionary loads lazily
 *
 * `pinyin-pro` (the library the server's pinyin search recall already uses,
 * so both romanise alike) carries its dictionary: its `pinyin` export alone
 * is several hundred kilobytes minified. It is never in the Console's main
 * bundle. A door calls {@link useHanRomanizer} with the text it derives from;
 * the first time that text holds a Chinese character the chunk is fetched,
 * and every subscribed door re-renders once it lands. Until then
 * {@link romanizeHan} returns its input unchanged and
 * {@link romanizerPending} answers `true`, so a door holds back its
 * "no identifier could be derived" hint rather than flash it. If the chunk
 * cannot be fetched (offline, a stale deploy) the doors fall back to that
 * hint and the hand-typed identifier: a visible, functional degradation.
 */

import * as React from 'react';
import {
  needsRomanizer,
  romanizeHan as romanizeWith,
  romanizeHanByCharacter as romanizeByCharacterWith,
  type PinyinFn,
} from '@objectstack/types/slug-han';

export { slugify } from '@objectstack/types/slug-han';

let pinyinFn: PinyinFn | null = null;
let failed = false;
let loading: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}

/**
 * Fetch the pinyin dictionary chunk (once; later calls share the request).
 * Resolves when it is ready; never rejects — a failed fetch leaves Chinese
 * text underivable, which the doors already explain.
 */
export function loadHanRomanizer(): Promise<void> {
  if (pinyinFn) return Promise.resolve();
  loading ??= import('pinyin-pro').then(
    (mod) => {
      pinyinFn = mod.pinyin as unknown as PinyinFn;
      failed = false;
      notify();
    },
    (err: unknown) => {
      // A later door may try again; until one succeeds, the doors ask for the
      // identifier by hand, as they did before this module existed.
      loading = null;
      failed = true;
      console.warn(
        'The pinyin dictionary could not be loaded, so identifiers are not derived from Chinese names; type the identifier instead.',
        err,
      );
      notify();
    },
  );
  return loading;
}

/**
 * `text` with each Chinese word replaced by ` <pinyin> ` (toneless, the word's
 * syllables joined). Text with no Chinese, Japanese text, and any text while
 * the dictionary has not loaded come back unchanged.
 */
export function romanizeHan(text: string): string {
  return pinyinFn ? romanizeWith(text, pinyinFn) : text;
}

/**
 * {@link romanizeHan} with each Chinese CHARACTER's reading as its own word,
 * for a door that takes initials (a new app's prefix). The same text comes
 * back unchanged as there.
 */
export function romanizeHanByCharacter(text: string): string {
  return pinyinFn ? romanizeByCharacterWith(text, pinyinFn) : text;
}

/**
 * True while `text` needs the dictionary and it has neither loaded nor
 * failed: the door's identifier is about to be derived, so a "could not
 * derive" hint would be wrong for that moment.
 */
export function romanizerPending(text: string): boolean {
  return !pinyinFn && !failed && needsRomanizer(text);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getVersion(): number {
  return version;
}

/**
 * Subscribe a door to the dictionary: when any of `texts` holds Chinese, the
 * chunk is fetched, and the component re-renders when it lands (or fails).
 * Returns a counter that changes at that moment, for a door whose identifier
 * lives in state and must be re-derived then.
 */
export function useHanRomanizer(...texts: string[]): number {
  const current = React.useSyncExternalStore(subscribe, getVersion, getVersion);
  const wanted = !pinyinFn && texts.some(needsRomanizer);
  React.useEffect(() => {
    if (wanted) void loadHanRomanizer();
  }, [wanted]);
  return current;
}

/**
 * Runs `onLand` once each time the pinyin dictionary lands after this
 * component mounted, and on no other render. A door whose identifier was left
 * empty by a Chinese name typed before the chunk arrived fills it here; a
 * person who later clears the identifier to type their own is not refilled,
 * because the dictionary does not land twice.
 */
export function useWhenRomanizerLands(onLand: () => void, ...texts: string[]): void {
  const version = useHanRomanizer(...texts);
  const seen = React.useRef(version);
  const latest = React.useRef(onLand);
  React.useEffect(() => {
    latest.current = onLand;
  });
  React.useEffect(() => {
    if (version === seen.current) return;
    seen.current = version;
    latest.current();
  }, [version]);
}
