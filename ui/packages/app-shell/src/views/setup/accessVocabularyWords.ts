// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The access vocabulary Setup says a permission set's cells and values with:
 * the operation words, the record-scope and app-visibility values, allowed or
 * not, the default-visibility values, and one sentence per kind of cell.
 *
 * Setup does not hold these words. They are the `messages.securityAccess*`
 * entries of `@objectstack/plugin-security`'s translation bundle
 * (`translations/access-vocabulary.ts` there), the one catalog the server's
 * access notice is said from too (ADR-0029 D8). The console already loads
 * that catalog for its language at boot (`GET /api/v1/i18n/translations/:locale`,
 * `loadLanguage` in the console; `transformSpecTranslations` lays the
 * `messages` group under the `app` namespace), so reading it here costs no
 * request: the words are read out of the loaded bundle, across the active
 * language chain, the way `useObjectLabel` reads a package name.
 *
 * When the bundle has no entry (no bundle loaded, or a server without the
 * vocabulary) a word reads as its English entry below, the same words the
 * notice falls back to. `accessVocabularyWords.test.ts` holds the ids, the
 * holes and the English below equal to the server's tables, so the two
 * surfaces cannot drift apart.
 *
 * The keys are Setup's own spellings (`obj.allowRead`, `scope.own`,
 * `apps.hidden`, `value.allowed`, `cell.object`), so a page asks its copy
 * formatter for a word as it asks for any other string.
 */

import * as React from 'react';
import { useObjectTranslation } from '@object-ui/i18n';

/** Setup's key for each word, and the served catalog id it reads. */
export const ACCESS_WORD_IDS = {
  'obj.allowRead': 'securityAccessOperationAllowRead',
  'obj.allowCreate': 'securityAccessOperationAllowCreate',
  'obj.allowEdit': 'securityAccessOperationAllowEdit',
  'obj.allowDelete': 'securityAccessOperationAllowDelete',
  'obj.allowDeleteOwn': 'securityAccessOperationAllowDeleteOwn',
  'obj.readScope': 'securityAccessOperationReadScope',
  'obj.writeScope': 'securityAccessOperationWriteScope',
  'obj.allowExport': 'securityAccessOperationAllowExport',
  'obj.allowTransfer': 'securityAccessOperationAllowTransfer',
  'obj.viewAllRecords': 'securityAccessOperationViewAllRecords',
  'obj.modifyAllRecords': 'securityAccessOperationModifyAllRecords',
  'obj.allowRestoreOwnDeleted': 'securityAccessOperationAllowRestoreOwnDeleted',
  'obj.manageRecycleBin': 'securityAccessOperationManageRecycleBin',
  'obj.viewAllFields': 'securityAccessOperationViewAllFields',
  'obj.fieldReadable': 'securityAccessOperationFieldReadable',
  'obj.fieldEditable': 'securityAccessOperationFieldEditable',
  'value.allowed': 'securityAccessValueAllowed',
  'value.notAllowed': 'securityAccessValueNotAllowed',
  'scope.own': 'securityAccessValueScopeOwn',
  'scope.own_and_reports': 'securityAccessValueScopeOwnAndReports',
  'scope.unit': 'securityAccessValueScopeUnit',
  'scope.unit_and_below': 'securityAccessValueScopeUnitAndBelow',
  'scope.company': 'securityAccessValueScopeCompany',
  'scope.org': 'securityAccessValueScopeOrg',
  'apps.hidden': 'securityAccessValueAppHidden',
  'apps.visible': 'securityAccessValueAppVisible',
  'apps.default_on': 'securityAccessValueAppDefaultOn',
  'apps.default_off': 'securityAccessValueAppDefaultOff',
  'value.private': 'securityAccessVisibilityPrivate',
  'value.public_read': 'securityAccessVisibilityPublicRead',
  'value.public_read_write': 'securityAccessVisibilityPublicReadWrite',
  'value.company_read': 'securityAccessVisibilityCompanyRead',
  'value.company_read_write': 'securityAccessVisibilityCompanyReadWrite',
  'value.public_read_company_write': 'securityAccessVisibilityPublicReadCompanyWrite',
  'cell.object': 'securityAccessCellObject',
  'cell.field': 'securityAccessCellField',
  'cell.system': 'securityAccessCellSystemPermission',
  'cell.tab': 'securityAccessCellApp',
} as const;

/** One word or cell sentence Setup reads from the served catalog. */
export type AccessWordKey = keyof typeof ACCESS_WORD_IDS;

/**
 * The English entry of each word: what a word reads as when the loaded bundle
 * has none. Equal to the server's `en` table, held so by the test beside this
 * module. Cell sentences spell their holes `{{name}}`, as the catalog does.
 */
export const ACCESS_WORD_FALLBACK: Readonly<Record<AccessWordKey, string>> = {
  'obj.allowRead': 'Read',
  'obj.allowCreate': 'Create',
  'obj.allowEdit': 'Edit',
  'obj.allowDelete': 'Delete',
  'obj.allowDeleteOwn': 'Delete own',
  'obj.readScope': 'Record scope (view)',
  'obj.writeScope': 'Record scope (change)',
  'obj.allowExport': 'Export',
  'obj.allowTransfer': 'Transfer',
  'obj.viewAllRecords': 'View all',
  'obj.modifyAllRecords': 'Modify all',
  'obj.allowRestoreOwnDeleted': 'Restore own deleted',
  'obj.manageRecycleBin': 'Manage recycle bin',
  'obj.viewAllFields': 'View all fields',
  'obj.fieldReadable': 'Readable',
  'obj.fieldEditable': 'Editable',
  'value.allowed': 'Allowed',
  'value.notAllowed': 'Not allowed',
  'scope.own': 'Own',
  'scope.own_and_reports': 'Own and reports',
  'scope.unit': 'Own department',
  'scope.unit_and_below': 'Department and below',
  'scope.company': 'Own company',
  'scope.org': 'Whole organization',
  'apps.hidden': 'Hidden',
  'apps.visible': 'Shown',
  'apps.default_on': 'Shown, and opened at first sign-in',
  'apps.default_off': 'Shown, not opened by default',
  'value.private': 'Only the owner',
  'value.public_read': 'Everyone can view',
  'value.public_read_write': 'Everyone can edit',
  'value.company_read': 'Own company can view',
  'value.company_read_write': 'Own company can edit',
  'value.public_read_company_write': 'Everyone can view, own company can edit',
  'cell.object': '{{object}} × {{operation}}',
  'cell.field': '{{object}}.{{field}} × {{operation}}',
  'cell.system': 'system function “{{name}}”',
  'cell.tab': 'app “{{app}}” visibility',
};

const ACCESS_WORD_KEYS = Object.keys(ACCESS_WORD_IDS) as AccessWordKey[];

/** Whether `key` names a word of the access vocabulary. */
export function isAccessWordKey(key: string): key is AccessWordKey {
  return Object.prototype.hasOwnProperty.call(ACCESS_WORD_IDS, key);
}

/** The words, one string per key: the served entry, else the English one. */
export type AccessWords = Readonly<Record<AccessWordKey, string>>;

/** The i18next surface the read needs (the shape `useObjectTranslation().i18n` has). */
interface BundleReader {
  language?: string;
  languages?: readonly string[];
  getResourceBundle?: (lng: string, ns: string) => unknown;
}

/** A served `messages` entry, from the first language in the active chain whose loaded bundle has it. */
function servedMessage(i18n: BundleReader | null | undefined, id: string): string | undefined {
  if (!i18n || typeof i18n.getResourceBundle !== 'function') return undefined;
  const chain = Array.isArray(i18n.languages) && i18n.languages.length > 0 ? i18n.languages : [i18n.language || 'en'];
  for (const lang of chain) {
    const bundle = i18n.getResourceBundle(lang, 'translation') as
      | { app?: { messages?: Record<string, unknown> } }
      | undefined;
    const word = bundle?.app?.messages?.[id];
    if (typeof word === 'string' && word.length > 0) return word;
  }
  return undefined;
}

/** Every word, read out of `i18n`'s loaded bundles. Exported for the tests. */
export function readAccessWords(i18n: BundleReader | null | undefined): AccessWords {
  const words = {} as Record<AccessWordKey, string>;
  for (const key of ACCESS_WORD_KEYS) words[key] = servedMessage(i18n, ACCESS_WORD_IDS[key]) ?? ACCESS_WORD_FALLBACK[key];
  return words;
}

/** Fills a word's `{{name}}` holes; a hole with no value stays as written. */
export function fillAccessWord(template: string, values?: Record<string, string | number>): string {
  if (!values) return template;
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole,
  );
}

/**
 * The record-scope words under the holes a Setup sentence names them by, so a
 * sentence says a scope in the word the page beside it shows
 * (objectstack#43150). ⛔ No copy table spells a scope word itself.
 */
export function scopeWordValues(words: AccessWords): Record<string, string> {
  return {
    scopeOwn: words['scope.own'],
    scopeOwnAndReports: words['scope.own_and_reports'],
    scopeUnit: words['scope.unit'],
    scopeUnitAndBelow: words['scope.unit_and_below'],
    scopeOrg: words['scope.org'],
  };
}

/**
 * The words in the console's language. The record keeps its identity until a
 * word changes (a bundle landing, a language switch), keyed on the words
 * themselves, so a formatter built over it can be a memo dependency.
 */
export function useAccessWords(): AccessWords {
  // Re-renders on a store write, so a bundle landing after first paint reaches the page.
  const { i18n } = useObjectTranslation();
  const signature = JSON.stringify(readAccessWords(i18n as BundleReader));
  return React.useMemo(() => JSON.parse(signature) as AccessWords, [signature]);
}
