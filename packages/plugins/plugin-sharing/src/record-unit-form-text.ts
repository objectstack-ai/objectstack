// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D5, D6] What Setup's sharing-rule form says where a rule cannot take
 * the business unit from the record, in the reader's language. The form shows
 * these sentences as they arrive and writes none of its own.
 *
 * The save doors refuse the same rules with a longer message for the author of a
 * definition (`record-unit-object.ts`). These are for an administrator, so they
 * name no key, column or database product.
 */

import { preferredLocaleFromHeader } from '@objectstack/spec/system';
import type { ShareLinkAnswerLocale } from '@objectstack/types';
import type { RecordUnitObstacle } from './record-unit-object.js';
import { recordUnitFormMessages } from './translations/record-unit-form.js';

/** One sentence for the form, and what to do about it where that is a sentence of its own. */
export interface RecordUnitFormSentence {
  message: string;
  remedy?: string;
}

/** Each case, by the ids of its message and its remedy. */
const SENTENCES = {
  'not-served': ['recordUnitNotServed'],
  'platform-object': ['recordUnitPlatformObject'],
  'not-saved-together': ['recordUnitOtherStorage'],
  'no-field': ['recordUnitNoField', 'recordUnitNoFieldRemedy'],
} as const satisfies Record<'not-served' | RecordUnitObstacle, readonly string[]>;

/** The sentence for `reason` in the request's language, else in the deployment's, else in English. */
export function recordUnitFormText(reason: keyof typeof SENTENCES, request?: ShareLinkAnswerLocale): RecordUnitFormSentence {
  const say = (id: keyof typeof recordUnitFormMessages.en): string => {
    const { i18n, acceptLanguage } = request ?? {};
    const key = `messages.${id}`;
    try {
      const locale = preferredLocaleFromHeader(acceptLanguage) ?? i18n?.getDefaultLocale?.();
      const said = locale ? i18n?.t?.(key, locale) : undefined;
      if (said && said !== key) return said;
    } catch {
      // A misbehaving i18n service never fails the list: the English sentence stands.
    }
    return recordUnitFormMessages.en[id];
  };
  const [message, remedy] = SENTENCES[reason];
  return remedy === undefined ? { message: say(message) } : { message: say(message), remedy: say(remedy) };
}
