/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the create and edit app pages say about a save, and about an app that
 * is not there (objectstack#44828): the `appPages.*` keys of the lazy
 * `@object-ui/i18n/namespaces/block-words` namespace, read through
 * {@link useAppPageTranslation} only.
 */
import * as React from 'react';
import { createSafeTranslation } from '@object-ui/i18n';
import { useBlockWordsNamespace } from '@object-ui/i18n/namespaces/block-words';

/**
 * The namespace's English, for a host without an `I18nProvider` and for a page
 * whose catalogues could not be fetched. Byte-identical to
 * `namespaces/block-words/en.ts`; `check:i18n-keys` holds the two together.
 */
const APP_PAGE_WORDS_DEFAULTS: Record<string, string> = {
  'appPages.titlePlaceholder': 'My Application',
  'appPages.logoAlt': 'App logo',
  'appPages.created': 'Application "{{title}}" created successfully',
  'appPages.createFailed': 'Failed to create application',
  'appPages.nameTaken':
    'An application with the identifier “{{name}}” already exists. Open it, or choose another identifier.',
  'appPages.updated': 'Application "{{title}}" updated successfully',
  'appPages.updateFailed': 'Failed to update application',
  'appPages.draftSaved': 'Draft saved',
  'appPages.notFound': 'Application "{{name}}" not found.',
  'appPages.unreadable': 'Application "{{name}}" could not be read for editing.',
  'appPages.unreadableReason': 'Application "{{name}}" could not be read for editing: {{reason}}',
};

const useWordsTranslation = createSafeTranslation(APP_PAGE_WORDS_DEFAULTS, 'appPages.draftSaved');

type Translate = ReturnType<typeof useWordsTranslation>['t'];

const unsaid: Translate = () => '';

/**
 * The pages' translator. Every word is empty until the page's language has
 * arrived, so a translated page never shows English for a moment; where the
 * language cannot be fetched the words are the English above.
 *
 * ⛔ The namespace hook runs first: it puts the words into the translator the
 * second one reads.
 */
export function useAppPageTranslation(): { t: Translate } {
  const namespace = useBlockWordsNamespace();
  const { t } = useWordsTranslation();
  return { t: namespace.status === 'loading' ? unsaid : t };
}

/**
 * Draws a page once its words are there. A page says them in toasts, after a
 * press that must not be answered by an empty one.
 */
export function AppPageWordsFrame({ children }: { children: React.ReactNode }) {
  const namespace = useBlockWordsNamespace();
  return namespace.status === 'loading' ? null : <>{children}</>;
}
