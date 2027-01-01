// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one reader of the words Setup's access pages say (objectstack#44832).
 *
 * The words are the lazy `setup-access` namespace of `@object-ui/i18n`, one
 * catalogue per console language. {@link SetupAccessFrame} waits for the
 * catalogue of the console's language; under it {@link useSetupAccessWords}
 * reads through i18next, so a counted sentence takes the plural form of that
 * language.
 *
 * Some of these surfaces also open where no frame stands: in Studio, which
 * speaks two languages by ruling (objectstack#25922). There a word is read from
 * the `en` and `zh-Hans` catalogues by the designer locale, so a dialog speaks
 * the language of the page it opens on. The same holds with no i18next instance
 * at all.
 *
 * ⛔ Nothing else under `views/setup/` picks a language: a page that asks
 * `isZhLocale` or `useMetadataLocale` for its words answers English in nine
 * languages, and that test refuses it.
 */

import * as React from 'react';
import { isRTL, useObjectTranslation } from '@object-ui/i18n';
import { SETUP_ACCESS_NAMESPACE_PROBE_KEY, useSetupAccessNamespace } from '@object-ui/i18n/namespaces/setup-access';
import enCatalogue from '@object-ui/i18n/namespaces/setup-access/en';
import zhCatalogue from '@object-ui/i18n/namespaces/setup-access/zh-Hans';
import { I18nNamespaceGate } from '../../../components/I18nNamespaceGate.js';
import { isZhLocale } from '../../metadata-admin/schema-field-label.js';
import { useMetadataLocale } from '../../metadata-admin/i18n.js';

/** The values of a sentence's holes. */
export type WordValues = Record<string, string | number>;

type Groups = (typeof enCatalogue)['setupAccess'];

/** The surfaces the namespace holds words for: `setupAccess.<group>`. */
export type SetupAccessGroup = keyof Groups;

type Leaves<T> = { [K in keyof T & string]: T[K] extends string ? K : `${K}.${Leaves<T[K]>}` }[keyof T & string];
type WithoutPluralSlot<K extends string> = K extends `${string}_${'one' | 'other'}` ? never : K;

/** A key of one group, as a page asks for it: a plural family by its base key. */
export type SetupAccessKey<G extends SetupAccessGroup> = WithoutPluralSlot<Leaves<Groups[G]>>;

/** One sentence, its holes filled. A counted sentence takes its number as `count`. */
export type SetupAccessSay<G extends SetupAccessGroup> = (key: SetupAccessKey<G>, values?: WordValues) => string;

/**
 * Fill `{token}` placeholders, and `{token|one|other}` with `one` when the
 * token's value is 1 and `other` when it is not ("1 person", "2 people"). A
 * token with no value is left as written.
 */
export function fill(template: string, values: WordValues): string {
  return template.replace(/\{(\w+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g, (whole, key: string, one?: string, other?: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) return whole;
    if (one === undefined || other === undefined) return String(values[key]);
    return Number(values[key]) === 1 ? one : other;
  });
}

/** A group's catalogue as one flat table, its holes in the `{token}` spelling {@link fill} reads. */
function flatten(node: object, prefix = '', into: Record<string, string> = {}): Record<string, string> {
  for (const [name, value] of Object.entries(node) as Array<[string, unknown]>) {
    if (typeof value === 'string') into[prefix + name] = value.replace(/\{\{(\w+)\}\}/g, '{$1}');
    else flatten(value as object, `${prefix}${name}.`, into);
  }
  return into;
}

const flatGroup = (group: SetupAccessGroup) => ({
  en: flatten(enCatalogue.setupAccess[group]),
  zh: flatten(zhCatalogue.setupAccess[group]),
});
const TWO_LANGUAGES: Record<SetupAccessGroup, { en: Record<string, string>; zh: Record<string, string> }> = {
  positions: flatGroup('positions'),
  members: flatGroup('members'),
  companies: flatGroup('companies'),
  directory: flatGroup('directory'),
  upgradeNotices: flatGroup('upgradeNotices'),
  accessOverview: flatGroup('accessOverview'),
  permissionSets: flatGroup('permissionSets'),
  datasources: flatGroup('datasources'),
  sharingRule: flatGroup('sharingRule'),
  assignmentRule: flatGroup('assignmentRule'),
  studioCounterpart: flatGroup('studioCounterpart'),
  approvalNote: flatGroup('approvalNote'),
};

/** A group's words for a two-language surface: Chinese for a Chinese locale, English otherwise. */
export function twoLanguageTable<G extends SetupAccessGroup>(group: G, locale: string): Record<SetupAccessKey<G>, string> {
  return TWO_LANGUAGES[group][isZhLocale(locale) ? 'zh' : 'en'] as Record<SetupAccessKey<G>, string>;
}

/** A formatter over {@link twoLanguageTable}. A counted sentence reads its `_one` slot for 1, where the language has one. */
export function twoLanguageSay<G extends SetupAccessGroup>(group: G, locale: string): SetupAccessSay<G> {
  const table = twoLanguageTable(group, locale) as Record<string, string>;
  return (key, values) => {
    const template = (values?.count === 1 ? table[`${key}_one`] : undefined) ?? table[key];
    return values ? fill(template, values) : template;
  };
}

/** The sentences whose text is stored as a name, so nothing invisible may enter it. */
const STORED_AS_A_NAME = new Set<string>(['positions.single.label', 'permissionSets.new.nameSuffix']);

/**
 * Each text value inside Unicode's own isolate marks. On a right-to-left page a
 * Latin name beside another, or a date after an Arabic word, is otherwise
 * reordered into its neighbours. A phrase that holds such marks itself (a list
 * of quoted names) shows no letter to tell its direction by, so it is marked
 * right to left, as its page is.
 */
const isolate = (value: string): string => `${value.includes('\u2068') ? '\u2067' : '\u2068'}${value}\u2069`;

/**
 * The choices of a native list that begin with a name. The browser finds a
 * choice by comparing the typed letter with its first character, which an
 * isolate mark would be, so there the name is closed by a right-to-left mark
 * instead: the number after it stays with the page's own words. A left-to-right
 * mark before it keeps the full stop or bracket a Latin name ends with. A name
 * that is a phrase itself ("name (source)") gives up the marks around its first
 * part. A name that begins with no letter keeps the isolate: its order needs it.
 */
const CHOICES_THAT_BEGIN_WITH_A_NAME = new Set<string>(['accessOverview.positionOption']);
const closed = (value: string): string => {
  // The overview's formatter stands a code point no text may hold at both ends until the sentence is read.
  const name = value.replace(/^(\p{NChar}?)\u2068([^\u2069]*)\u2069/u, '$1$2');
  const first = name.replace(/^\p{NChar}/u, '');
  if (!/^\p{L}/u.test(first)) return isolate(value);
  return /^[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(first) ? `${name}\u200F` : `${name}\u200E\u200F`;
};

/** Names in a row. On a right-to-left page, which its comma tells, each stands apart, so Latin names keep the list's order. */
export function joinNames(names: readonly string[], separator: string): string {
  return (separator.includes('،') ? names.map(isolate) : names).join(separator);
}

function isolated(values: WordValues | undefined, mark = isolate): WordValues | undefined {
  if (!values) return values;
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? mark(value) : value]),
  );
}

const FramedContext = React.createContext(false);

/** Waits for the catalogue of the console's language, then draws the page in it. */
export function SetupAccessFrame({ children }: { children: React.ReactNode }): React.ReactElement {
  const namespace = useSetupAccessNamespace();
  return (
    <I18nNamespaceGate name="setup-access" namespace={namespace}>
      <FramedContext.Provider value={true}>{children}</FramedContext.Provider>
    </I18nNamespaceGate>
  );
}

/**
 * {@link SetupAccessFrame} for one control among others, such as a field of a record
 * form: `fallback` stands while the catalogue loads, in place of a page's skeleton. A
 * catalogue that cannot be fetched leaves the control usable, in Chinese or English.
 */
export function SetupAccessInlineFrame({ fallback, children }: { fallback: React.ReactNode; children: React.ReactNode }): React.ReactElement {
  const { status } = useSetupAccessNamespace();
  if (status === 'loading') return <>{fallback}</>;
  return <FramedContext.Provider value={status === 'ready'}>{children}</FramedContext.Provider>;
}

/** A group's formatter in the language of the page it is drawn on, and that language. */
export function useSetupAccessWords<G extends SetupAccessGroup>(group: G): { locale: string; say: SetupAccessSay<G> } {
  const framed = React.useContext(FramedContext);
  const { t, language } = useObjectTranslation();
  const designerLocale = useMetadataLocale();
  // One identity for as long as the words are the same: a page keys its memos on the formatter.
  return React.useMemo(() => {
    // Under a frame the namespace's probe key is there. With no i18next instance it reads as itself.
    if (!framed || t('setupAccess.positions.list.title') === SETUP_ACCESS_NAMESPACE_PROBE_KEY) {
      return { locale: designerLocale, say: twoLanguageSay(group, designerLocale) };
    }
    const say: SetupAccessSay<G> = (key, values) => {
      const path = `setupAccess.${group}.${key}`;
      if (!isRTL(language) || STORED_AS_A_NAME.has(`${group}.${key}`)) return t(path, values);
      return t(path, isolated(values, CHOICES_THAT_BEGIN_WITH_A_NAME.has(`${group}.${key}`) ? closed : isolate));
    };
    return { locale: language, say };
  }, [framed, t, language, designerLocale, group]);
}
