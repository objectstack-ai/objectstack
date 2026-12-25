// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words Setup's permission-set pages say (objectstack#41280, epic
 * objectstack#41276 phase 1).
 *
 * They are `setupAccess.permissionSets.*` of the lazy `setup-access` namespace
 * (`@object-ui/i18n`), read through `../positions/setupAccessWords.tsx`
 * (objectstack#44832): in the console's language under a `SetupAccessFrame`,
 * in two languages where none stands (Studio's set page draws the same tabs).
 * Add a word to every catalogue there, never here.
 *
 * The `zh-Hans` values are the approved mockup's copy, word for word
 * (`mockups/positions-v6.html`, phase 1, at the evidence commit the epic
 * names); the states the mockup does not draw (loading, a failed read, a
 * refused or concurrent save) are said the way the positions pages say them.
 *
 * The operation words (`obj.allowRead`, `obj.fieldReadable`, …), the record
 * scopes (`scope.own`, …) and the app visibility values (`apps.hidden`, …) are
 * not among them: they are the served access vocabulary
 * (`../accessVocabularyWords.ts`), the words the upgrade notices and the
 * server's access notice say too, and the formatter answers them from it.
 */

import * as React from 'react';
import { twoLanguageTable, useSetupAccessWords, type SetupAccessKey, type WordValues } from '../positions/setupAccessWords.js';
import { fillAccessWord, isAccessWordKey, scopeWordValues, useAccessWords, type AccessWordKey } from '../accessVocabularyWords.js';

/** A key the namespace spells: a counted sentence by its base key. */
export type PermissionSetsTableKey = SetupAccessKey<'permissionSets'>;

/** A key the formatter answers: one of those, or an access word's. */
export type PermissionSetsCopyKey = PermissionSetsTableKey | AccessWordKey;

/** The words for a two-language surface: `zh-Hans` for a Chinese locale, `en` otherwise. */
export function permissionSetsCopy(locale: string): Record<PermissionSetsTableKey, string> {
  return twoLanguageTable('permissionSets', locale);
}

/** The publish gate's rule for a hierarchy record depth this deployment does not enforce. */
const HIERARCHY_SCOPE_RULE = 'hierarchy-scope-capability-required';

/**
 * Whether a permission set's publish was refused for its hierarchy record
 * depths and for nothing else. The server's sentence names one grant and the
 * change to make; each Setup dialog that can meet the refusal says its own,
 * which also says what happened to the save and where to make that change
 * (objectstack#42649, objectstack#42658). One that names another rule as well
 * keeps the server's.
 */
export function refusedForHierarchyScope(error: unknown): boolean {
  const issues = (error as { issues?: unknown } | null | undefined)?.issues;
  return (
    Array.isArray(issues) &&
    issues.length > 0 &&
    issues.every((issue) => (issue as { rule?: unknown } | null)?.rule === HIERARCHY_SCOPE_RULE)
  );
}

export type PermissionSetsC = (key: PermissionSetsCopyKey, values?: WordValues) => string;

/** The formatter over the namespace's words and the access words, and the language of the first. */
export function usePermissionSetsCopy(): { locale: string; c: PermissionSetsC } {
  const { locale, say } = useSetupAccessWords('permissionSets');
  const words = useAccessWords();
  // Effects and memos of these pages key on the formatter: one identity for as long as the words are the same.
  const c = React.useMemo<PermissionSetsC>(
    () => (key, values) =>
      isAccessWordKey(key) ? fillAccessWord(words[key], values) : say(key, { ...scopeWordValues(words), ...values }),
    [say, words],
  );
  return { locale, c };
}
