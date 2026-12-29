/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the embeddable form says where its author wrote no `texts` of their own
 * (objectstack#44828). `embeddableForm.*` are keys of the lazy
 * `@object-ui/i18n/namespaces/block-words` namespace; `publicForm.*` are the
 * packs' own, shared with the console's public form page.
 */
import { createSafeTranslation } from '@object-ui/i18n';
import { useBlockWordsNamespace } from '@object-ui/i18n/namespaces/block-words';

// The English, for a host without an `I18nProvider` and for a page whose
// catalogues could not be fetched. Byte-identical to the `en` pack and to
// `namespaces/block-words/en.ts`; `check:i18n-keys` holds them together. One
// table for each reader below: a table passed to two is counted differently by
// the two gates that walk these tables.
const PUBLIC_FORM_DEFAULTS: Record<string, string> = {
  'publicForm.submit': 'Submit',
  'publicForm.submitting': 'Submitting…',
  'publicForm.poweredBy': 'Powered by ObjectStack',
  'publicForm.thankYouTitle': 'Thank you!',
  'publicForm.thankYouMessage': 'Your submission has been received successfully.',
  'publicForm.redirecting': 'Redirecting in {{seconds}} seconds…',
};

const EMBEDDABLE_FORM_DEFAULTS: Record<string, string> = {
  'embeddableForm.requiredHint': '* Required field',
  'embeddableForm.secureNotice':
    'Your information is transmitted securely and only used to respond to your request.',
  'embeddableForm.submitAnother': 'Submit Another Response',
  'embeddableForm.consentLabel': 'I agree to the privacy policy.',
  'embeddableForm.privacyPolicy': 'Privacy policy',
  'embeddableForm.consentRequired': 'Please accept the privacy policy to continue.',
  'embeddableForm.rateLimited': 'Please take a moment to review your answers before submitting.',
  'embeddableForm.submitFailed': 'Failed to submit form. Please try again.',
};

/** `publicForm.*`: in the pack, so there from the start. */
export const usePublicFormTranslation = createSafeTranslation(PUBLIC_FORM_DEFAULTS, 'publicForm.submit');

const useWordsTranslation = createSafeTranslation(EMBEDDABLE_FORM_DEFAULTS, 'embeddableForm.requiredHint');

type Translate = ReturnType<typeof useWordsTranslation>['t'];

const unsaid: Translate = () => '';

/**
 * `embeddableForm.*`. Every word is empty until the page's language has
 * arrived, so a translated form never shows English for a moment; where the
 * language cannot be fetched the words are the English above. `loading` says
 * the words are still empty.
 *
 * ⛔ The namespace hook runs first: it puts the words into the translator the
 * second one reads.
 */
export function useEmbeddableFormTranslation(): { t: Translate; loading: boolean } {
  const namespace = useBlockWordsNamespace();
  const { t } = useWordsTranslation();
  const loading = namespace.status === 'loading';
  return { t: loading ? unsaid : t, loading };
}
