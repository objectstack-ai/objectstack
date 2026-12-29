// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The translations of a package an install writes item by item: an app's
 * paired customization package (`<base>.custom`) and the organization
 * customization package. Under which names they are written, what of the texts
 * held here that takes away, and what becomes of the item an earlier install
 * left.
 *
 * ## The names
 *
 * An export carries translations as bundles by language, without the names of
 * its items. Stored translations of one language merge in the order of their
 * item names, and the later name wins
 * (`packages/core/src/fallbacks/authored-translation-sync.ts`). So a text
 * written under a name of the package's own would hide a later rename, or lose
 * to a held one, by nothing but the alphabet. Under the name Studio gives the
 * rename there is one item for both, and the newer text is served
 * ({@link withTranslationsNamedAsStudioDoes}). A thing the file gives no text
 * for is not written: Studio leaves an item of empty maps when a rename is
 * cleared, the export carries it, and saved whole it would take away the text
 * held here for nothing.
 *
 * ## The item an earlier install left (#46793)
 *
 * Until then an install wrote every text of a language into one item named
 * after the package and the language (`crm_custom_zh_cn`). An install that
 * writes a text of that language takes it over ({@link withEarlierItemsTakenOver}): the
 * file's texts stand under Studio's names, and the earlier item is emptied
 * with the other writes and removed after them. Emptied first, because a write
 * can be put back and a removal cannot: an install that fails half way leaves
 * the item as it was. ⛔ No other item is touched. One that somebody named by
 * hand (`zh_cn`) keeps its name, its texts and its place in the order.
 *
 * ## What is lost is named
 *
 * Each item of the file is saved whole over the held one of its name, and an
 * earlier item is taken over whole. Each text that takes away and the file
 * does not carry is answered in `replacedTexts` ({@link replacedTranslationTexts}).
 */

import { deepMerge } from '@objectstack/core';
import { clientFacingFailureText, type ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { PairInstallItem } from './marketplace-install-local-customization-pair.js';

const TRANSLATION_TYPE = 'translation';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/** `text` in the item-name grammar, as Studio's `translationItemName` writes it. */
const snake = (text: string): string => text.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');

/**
 * The item Studio stores the names of `owner` in `locale` in, one per thing
 * and language: `OWNER_KIND_LOCALE` (`translationItemName`,
 * `ui/packages/app-shell/src/views/metadata-admin/translationItemWrite.ts`). A
 * name that would not start with a letter takes `prefix`.
 */
function studioItemName(owner: string, kind: string, locale: string, prefix: string = kind): string {
    const name = `${snake(owner)}_${kind}_${snake(locale)}`;
    return /^[a-z]/.test(name) ? name : `${prefix}_${name}`;
}

/**
 * The groups of texts that Studio stores per thing, beside `objects`, and how
 * it names their items: a dashboard's, a report's, a page's and a dataset's
 * names (`itemTextTranslation.ts`, `studio-design/useItemTexts.ts`) and an
 * app's menu (`menuTranslationName`, `layout/designModeMenuSave.ts`). Studio
 * writes no item of its own for any other group (`messages`, `picklists`,
 * `flows` and the rest): nothing there is renamed under a name to agree with.
 */
const GROUPS_OF_ITEMS: ReadonlyMap<string, { readonly kind: string; readonly prefix?: string }> = new Map([
    ['dashboards', { kind: 'dashboard' }],
    ['reports', { kind: 'report' }],
    ['pages', { kind: 'page' }],
    ['datasets', { kind: 'dataset' }],
    ['apps', { kind: 'menu', prefix: 'app' }],
]);

/** Whether a key of a translation item describes the item; every other key is a group of texts. */
const describesItem = (key: string): boolean => ['name', 'label', 'locale', 'overrides'].includes(key) || key.startsWith('_');

/** Whether `node` gives no text and nothing else either: a blank, which no reader is served, or a map or list of nothing. A value that is no text is not nothing: the save door refuses it. */
const holdsNothing = (node: unknown): boolean => node === ''
    || (Array.isArray(node) ? node.every(holdsNothing) : isRecord(node) && Object.values(node).every(holdsNothing));

/** One item's share of a translation: the name it is stored under, its place in the file, its groups. */
interface Share { readonly name: string; readonly at: string; readonly groups: Record<string, unknown> }

/** The shares of `objects`: an object's views each have an item of their own in Studio, and the rest of it is one. */
function sharesOfObject(object: string, node: unknown, locale: string): Share[] {
    const shareOf = (name: string, at: string, own: unknown): Share => ({ name, at: `objects.${object}${at}`, groups: { objects: { [object]: own } } });
    const fieldsName = studioItemName(object, 'fields', locale, 'object');
    if (!isRecord(node) || !isRecord(node._views)) return [shareOf(fieldsName, '', node)];
    const { _views: views, ...rest } = node;
    return [
        ...(Object.keys(rest).length > 0 ? [shareOf(fieldsName, '', rest)] : []),
        // A view is stored as `<object>.<key>`, and its names under its key.
        ...Object.entries(views).map(([key, view]) =>
            shareOf(studioItemName(`${object}.${key}`, 'view', locale), `._views.${key}`, { _views: { [key]: view } })),
    ];
}

/**
 * `items` with each language's translation split into the items Studio stores
 * a rename under: `<object>_fields_<locale>` for an object with its fields,
 * `<view>_view_<locale>`, `<dashboard>_dashboard_<locale>`, and so on
 * ({@link GROUPS_OF_ITEMS}). A group Studio stores under no name of its own
 * stays in one item under the name `items` gives it. The keys that describe
 * the item stay beside each share, so one the save door refuses, `overrides`,
 * is refused here too and never dropped. Two shares of one name are one item,
 * and a share that {@link holdsNothing} is none.
 */
export function withTranslationsNamedAsStudioDoes(items: readonly PairInstallItem[]): PairInstallItem[] {
    return items.flatMap((entry) => {
        const { locale } = entry.item;
        if (entry.type !== TRANSLATION_TYPE || typeof locale !== 'string') return [entry];
        const described = Object.fromEntries(Object.entries(entry.item).filter(([key]) => describesItem(key)));
        const shares: Share[] = [];
        const rest: Record<string, unknown> = {};
        for (const [group, texts] of Object.entries(entry.item)) {
            if (describesItem(group)) continue;
            const named = GROUPS_OF_ITEMS.get(group);
            if (!isRecord(texts) || (group !== 'objects' && named === undefined)) rest[group] = texts;
            else if (named === undefined) shares.push(...Object.entries(texts).flatMap(([object, node]) => sharesOfObject(object, node, locale)));
            else {
                for (const [owner, node] of Object.entries(texts)) {
                    shares.push({ name: studioItemName(owner, named.kind, locale, named.prefix), at: `${group}.${owner}`, groups: { [group]: { [owner]: node } } });
                }
            }
        }
        const written = new Map<string, PairInstallItem>();
        for (const { name, at, groups } of shares) {
            if (holdsNothing(groups)) continue;
            const held = written.get(name);
            written.set(name, held === undefined
                ? { ...entry, name, path: `${entry.path}.${at}`, item: { ...described, name, ...groups } }
                : { ...held, item: deepMerge(held.item, groups) });
        }
        const keepsItsOwn = !holdsNothing(rest) || (written.size === 0 && described.overrides !== undefined);
        return [...written.values(), ...(keepsItsOwn ? [{ ...entry, item: { ...described, ...rest } }] : [])];
    });
}

/** One language, however its tag is spelled. */
const sameLanguage = (a: unknown, b: unknown): boolean =>
    typeof a === 'string' && typeof b === 'string' && snake(a) === snake(b);

/** What {@link withEarlierItemsTakenOver} answers. */
export interface TranslationsToWrite {
    /** Every item the install checks and writes, the emptied earlier ones last. */
    readonly items: PairInstallItem[];
    /** The names of those the install removes once everything is written. */
    readonly takenOver: ReadonlySet<string>;
}

/**
 * The items of a file whose translations `planned` names after the package and
 * `items` as Studio does ({@link withTranslationsNamedAsStudioDoes}), and with
 * them each item of `held`, the package's published translations, that an
 * earlier install left under a name of `planned`: as an item that holds no
 * text. Only where the file gives a text of its language, and only one of the
 * language the file writes there; one that holds another language by now is
 * somebody's own. A name the file still writes itself is replaced by that
 * write and needs no more. Pure.
 */
export function withEarlierItemsTakenOver(
    planned: readonly PairInstallItem[],
    items: readonly PairInstallItem[],
    held: readonly unknown[],
): TranslationsToWrite {
    const written = items.filter(({ type }) => type === TRANSLATION_TYPE);
    const givesText = (locale: unknown): boolean => written.some(({ item }) => sameLanguage(item.locale, locale) && textsOf(item).length > 0);
    const earlier = planned.filter(({ type, name, item }) => type === TRANSLATION_TYPE
        && !written.some((one) => one.name === name) && givesText(item.locale)
        && held.some((row) => isRecord(row) && row.name === name && sameLanguage(row.locale, item.locale)));
    return {
        items: [...items, ...earlier.map(({ name, item, ...rest }) => ({ ...rest, name, item: { name, locale: item.locale } }))],
        takenOver: new Set(earlier.map(({ name }) => name)),
    };
}

/** One text a held translation gives that no item of the file does. */
export interface ReplacedTranslationText {
    /** Its path: under `objects` for an object's text (`sys_user.fields.email.label`), else from its group (`dashboards.sales.label`). */
    readonly key: string;
    /** The text it has here now. */
    readonly held: string;
}

/** The texts an install takes away with one translation item. */
export interface ReplacedTranslationTexts {
    readonly type: 'translation';
    readonly name: string;
    readonly locale: string;
    readonly removed: readonly ReplacedTranslationText[];
}

/** The texts of `node`, each under its dotted path. A list of words (an app entry's `keywords`) is one text, and a blank is none. */
function textsAt(node: unknown, path: readonly string[]): ReplacedTranslationText[] {
    if (holdsNothing(node)) return [];
    if (typeof node === 'string') return [{ key: path.join('.'), held: node }];
    if (Array.isArray(node)) return [{ key: path.join('.'), held: node.join(', ') }];
    return isRecord(node) ? Object.entries(node).flatMap(([key, value]) => textsAt(value, [...path, key])) : [];
}

/** The texts of a translation item's body. */
const textsOf = (item: Record<string, unknown>): ReplacedTranslationText[] => Object.entries(item)
    .flatMap(([group, texts]) => (describesItem(group) ? [] : textsAt(texts, group === 'objects' ? [] : [group])));

/**
 * The texts an install of `items` takes away: those a translation of `held`,
 * the package's published ones, gives, where an item of the same name is
 * written, and no item of the file gives in that language. An item is saved
 * whole over the held one, so they are gone, and the answer names them as it
 * names a removed field. A text the file words another way is the file's to
 * change, and an item the file does not write is kept: neither is named. Pure.
 */
export function replacedTranslationTexts(items: readonly PairInstallItem[], held: readonly unknown[]): ReplacedTranslationTexts[] {
    const translations = items.filter(({ type }) => type === TRANSLATION_TYPE);
    const carried = (locale: unknown): Set<string> => new Set(translations
        .filter(({ item }) => sameLanguage(item.locale, locale)).flatMap(({ item }) => textsOf(item).map(({ key }) => key)));
    return translations.flatMap(({ name }) => {
        const row = held.find((candidate) => isRecord(candidate) && candidate.name === name);
        if (!isRecord(row)) return [];
        const kept = carried(row.locale);
        const removed = textsOf(row).filter(({ key }) => !kept.has(key));
        return removed.length > 0 ? [{ type: TRANSLATION_TYPE, name, locale: String(row.locale), removed }] : [];
    });
}

/** The sentences naming every text taken away, for the door's log line and answer note. */
export function replacedTranslationTextsSentence(packageId: string, replaced: readonly ReplacedTranslationTexts[]): string {
    const listed = replaced.map(({ name, removed }) => `translation '${name}' (${removed.map(({ key, held }) => `${key} '${held}'`).join(', ')})`);
    return `The install removes ${replaced.reduce((count, { removed }) => count + removed.length, 0)} translated text(s) '${packageId}' held here `
        + `that its file does not carry: ${listed.join('; ')}. The file's translations take the place of the ones held here whole, so readers of `
        + 'the language see what another translation gives, or the text itself. Save a text again to have it back.';
}

/** The two answer keys that name `replaced`; none when there is nothing to name. */
export function replacedTranslationTextsAnswer(
    packageId: string,
    replaced: readonly ReplacedTranslationTexts[],
): { replacedTexts?: readonly ReplacedTranslationTexts[]; replacedTextsNote?: string } {
    return replaced.length > 0
        ? { replacedTexts: replaced, replacedTextsNote: replacedTranslationTextsSentence(packageId, replaced) }
        : {};
}

/** The published translations of `packageId`, or none asked for when `items` write none. */
export async function heldTranslationsOf(
    protocol: Pick<ObjectStackProtocolImplementation, 'getMetaItems'>,
    packageId: string,
    items: readonly PairInstallItem[],
): Promise<readonly unknown[]> {
    if (!items.some(({ type }) => type === TRANSLATION_TYPE)) return [];
    return (await protocol.getMetaItems({ type: TRANSLATION_TYPE, packageId })).items;
}

/**
 * Remove the emptied items of {@link withEarlierItemsTakenOver}, each only as
 * this install left it (`versions`, by name, what its save answered). Answers
 * the ones that stay, with why: the install is complete without the removal,
 * and the next one of the same language removes them.
 */
export async function removeTakenOverTranslations(
    protocol: Pick<ObjectStackProtocolImplementation, 'deleteMetaItem'>,
    packageId: string,
    versions: ReadonlyMap<string, string | undefined>,
    actor: string | null,
): Promise<Array<{ name: string; why: string }>> {
    const stay: Array<{ name: string; why: string }> = [];
    for (const [name, version] of versions) {
        try {
            await protocol.deleteMetaItem({
                type: TRANSLATION_TYPE, name, packageId,
                ...(version !== undefined ? { parentVersion: version } : {}), ...(actor ? { actor } : {}),
                message: `its texts are stored under the names Studio uses since an install of package '${packageId}'`,
            });
        } catch (error) {
            stay.push({ name, why: clientFacingFailureText(error, 'its deletion failed') });
        }
    }
    return stay;
}

/** The sentence that names the items {@link removeTakenOverTranslations} removed. */
export const takenOverTranslationsSentence = (names: readonly string[]): string =>
    `${names.map((name) => `Translation '${name}'`).join(', ')} of an earlier install ${names.length > 1 ? 'are' : 'is'} gone: `
    + 'the texts of the file are stored under the names Studio uses, so a later rename there replaces them.';

/**
 * The sentences that name the items {@link removeTakenOverTranslations} could
 * not remove, for the door's log line and answer note: each is among the items
 * written, and holds no text.
 */
export const stayingTranslationsSentence = (stay: ReadonlyArray<{ readonly name: string; readonly why: string }>): string =>
    stay.map(({ name, why }) => `Translation '${name}' of an earlier install was emptied and could not be removed (${why}): `
        + 'the texts of the file are stored under the names Studio uses, and this item holds none. '
        + 'Remove it, or install the package again.').join(' ');
