// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A menu entry that names a value which does not exist (objectstack#47788):
 * `{today}` or a misspelt selector in its `filters`, `recordId` or `params`.
 * `resolveHref` finds it where the context says which selectors the app
 * declares, and answers no address; every menu greys the entry and says why.
 *
 * @module
 */

import { useObjectTranslation } from '@object-ui/i18n';
import { useBlockWordsNamespace } from '@object-ui/i18n/namespaces/block-words';

/**
 * The ids of the context selectors `app` declares, for
 * `NavTemplateContext.contextSelectorIds`. `undefined` while there is no app to
 * ask: no name is called unknown then.
 */
export function declaredSelectorIds(app: unknown): readonly string[] | undefined {
  if (!app || typeof app !== 'object') return undefined;
  const selectors = (app as { contextSelectors?: unknown }).contextSelectors;
  if (!Array.isArray(selectors)) return [];
  return selectors.map((selector) => selector?.id).filter((id): id is string => typeof id === 'string');
}

function Reason({ name }: { name: string }) {
  const { t } = useObjectTranslation();
  return (
    <>
      {t('navUnknownName.reason', {
        defaultValue: "This menu item can't be opened: its settings use “{{name}}”, which doesn't exist. Ask an administrator to fix it.",
        name,
      })}
    </>
  );
}

/**
 * Why the entry opens nothing. The words load on demand, when a menu first
 * draws such an entry, and nothing is said until they are in the page's language.
 * ⛔ The namespace is asked in the PARENT of what reads its key: it joins the translator while this renders.
 */
function UnknownNavNameReason({ name }: { name: string }) {
  return useBlockWordsNamespace().status === 'loading' ? null : <Reason name={name} />;
}

/** One function for every row: a menu row is memoised on it. */
export const describeUnknownNavName = (name: string) => <UnknownNavNameReason name={name} />;
