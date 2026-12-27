// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The refusals of a password an administrator typed in Setup's Create User or
 * Set Password (`resolvePassword` in `admin-user-endpoints.ts`), in the
 * administrator's words.
 *
 * Both dialogs are object actions, so the Console has no text of its own for
 * their refusals: it shows the refusal's `userMessage`
 * (`ApiErrorSchema.userMessage`) in place of `message`. `message` keeps its
 * English for logs, developers and any client that reads it.
 */

import { pickSentenceLocale } from '@objectstack/core';
import { preferredLocaleFromHeader } from '@objectstack/spec/system';
import type { EndpointResult } from './admin-user-endpoints.js';

/** Why the typed password is refused, by what the sentence says. */
export type PasswordRefusal = 'devSeed' | 'tooSimple' | 'tooShort' | 'tooLong';

/** Where a length sentence carries the deployment's limit. */
const LIMIT = '{limit}';

/**
 * One table per language on the platform locale table. `devSeed` is the
 * sentence the Console's own password pages show for the same refusal
 * (`auth.login.errors.defaultPasswordChoice` in its language packs).
 * `tooSimple` names all four kinds of character, because a password that
 * mixes them all passes whatever number of kinds the deployment asks for.
 */
export const PASSWORD_REFUSAL_COPY = {
  en: {
    devSeed: 'This is a default password meant for development only, so this system does not accept it. Choose a different password.',
    tooSimple: 'This password is too simple. Choose one that mixes uppercase letters, lowercase letters, digits and symbols.',
    tooShort: `This password is too short. Choose one with at least ${LIMIT} characters.`,
    tooLong: `This password is too long. Choose one with at most ${LIMIT} characters.`,
  },
  'zh-Hans': {
    devSeed: '这是仅供开发使用的默认密码，本系统不接受。请设置其他密码。',
    tooSimple: '密码过于简单。请设置同时包含大写字母、小写字母、数字和符号的密码。',
    tooShort: `密码太短。请设置至少 ${LIMIT} 个字符的密码。`,
    tooLong: `密码太长。请设置不超过 ${LIMIT} 个字符的密码。`,
  },
  'zh-Hant': {
    devSeed: '這是僅供開發使用的預設密碼，本系統不接受。請設定其他密碼。',
    tooSimple: '密碼過於簡單。請設定同時包含大寫字母、小寫字母、數字和符號的密碼。',
    tooShort: `密碼太短。請設定至少 ${LIMIT} 個字元的密碼。`,
    tooLong: `密碼太長。請設定不超過 ${LIMIT} 個字元的密碼。`,
  },
  es: {
    devSeed: 'Esta es una contraseña predeterminada solo para desarrollo, por lo que este sistema no la acepta. Elige otra contraseña.',
    tooSimple: 'Esta contraseña es demasiado sencilla. Elige una que combine letras mayúsculas, letras minúsculas, números y símbolos.',
    tooShort: `Esta contraseña es demasiado corta. Elige una de al menos ${LIMIT} caracteres.`,
    tooLong: `Esta contraseña es demasiado larga. Elige una de ${LIMIT} caracteres como máximo.`,
  },
  ar: {
    devSeed: 'هذه كلمة مرور افتراضية مخصصة للتطوير فقط، لذلك لا يقبلها هذا النظام. اختر كلمة مرور مختلفة.',
    tooSimple: 'كلمة المرور هذه بسيطة جدًا. اختر كلمة مرور تجمع بين الأحرف الكبيرة والأحرف الصغيرة والأرقام والرموز.',
    tooShort: `كلمة المرور هذه قصيرة جدًا. اختر كلمة مرور أطول. الحد الأدنى لعدد الأحرف: ${LIMIT}.`,
    tooLong: `كلمة المرور هذه طويلة جدًا. اختر كلمة مرور أقصر. الحد الأقصى لعدد الأحرف: ${LIMIT}.`,
  },
  fr: {
    devSeed: 'Il s\'agit d\'un mot de passe par défaut réservé au développement : ce système ne l\'accepte pas. Choisissez un autre mot de passe.',
    tooSimple: 'Ce mot de passe est trop simple. Choisissez-en un qui combine majuscules, minuscules, chiffres et symboles.',
    tooShort: `Ce mot de passe est trop court. Choisissez-en un d'au moins ${LIMIT} caractères.`,
    tooLong: `Ce mot de passe est trop long. Choisissez-en un de ${LIMIT} caractères au maximum.`,
  },
  'pt-BR': {
    devSeed: 'Esta é uma senha padrão apenas para desenvolvimento, por isso este sistema não a aceita. Escolha outra senha.',
    tooSimple: 'Esta senha é simples demais. Escolha uma que combine letras maiúsculas, letras minúsculas, números e símbolos.',
    tooShort: `Esta senha é curta demais. Escolha uma com pelo menos ${LIMIT} caracteres.`,
    tooLong: `Esta senha é longa demais. Escolha uma com no máximo ${LIMIT} caracteres.`,
  },
  ru: {
    devSeed: 'Это стандартный пароль только для разработки, поэтому эта система его не принимает. Выберите другой пароль.',
    tooSimple: 'Этот пароль слишком простой. Выберите пароль, в котором есть заглавные и строчные буквы, цифры и символы.',
    tooShort: `Этот пароль слишком короткий. Выберите пароль длиннее. Минимальное число символов: ${LIMIT}.`,
    tooLong: `Этот пароль слишком длинный. Выберите пароль короче. Максимальное число символов: ${LIMIT}.`,
  },
  de: {
    devSeed: 'Dies ist ein Standardpasswort nur für die Entwicklung, daher akzeptiert dieses System es nicht. Wählen Sie ein anderes Passwort.',
    tooSimple: 'Dieses Passwort ist zu einfach. Wählen Sie eines, das Großbuchstaben, Kleinbuchstaben, Ziffern und Sonderzeichen kombiniert.',
    tooShort: `Dieses Passwort ist zu kurz. Wählen Sie eines mit mindestens ${LIMIT} Zeichen.`,
    tooLong: `Dieses Passwort ist zu lang. Wählen Sie eines mit höchstens ${LIMIT} Zeichen.`,
  },
  ja: {
    devSeed: 'これは開発専用の既定のパスワードのため、このシステムでは使用できません。別のパスワードを設定してください。',
    tooSimple: 'このパスワードは単純すぎます。大文字、小文字、数字、記号を組み合わせたパスワードを設定してください。',
    tooShort: `このパスワードは短すぎます。${LIMIT} 文字以上のパスワードを設定してください。`,
    tooLong: `このパスワードは長すぎます。${LIMIT} 文字以内のパスワードを設定してください。`,
  },
  ko: {
    devSeed: '개발 전용 기본 비밀번호이므로 이 시스템에서 사용할 수 없습니다. 다른 비밀번호를 사용하세요.',
    tooSimple: '비밀번호가 너무 단순합니다. 대문자, 소문자, 숫자, 기호를 함께 사용한 비밀번호를 입력하세요.',
    tooShort: `비밀번호가 너무 짧습니다. ${LIMIT}자 이상의 비밀번호를 사용하세요.`,
    tooLong: `비밀번호가 너무 깁니다. ${LIMIT}자 이하의 비밀번호를 사용하세요.`,
  },
} as const satisfies Record<string, Record<PasswordRefusal, string>>;

const PASSWORD_REFUSAL_LOCALES = Object.keys(PASSWORD_REFUSAL_COPY) as (keyof typeof PASSWORD_REFUSAL_COPY)[];

/**
 * `refusal`, carrying its `userMessage` in the language the request prefers
 * (the Console sends its in-app language as `Accept-Language`), in English
 * when it names none or one this table does not write. Nothing else of the
 * refusal changes. `limit` is the length a `tooShort` or `tooLong` sentence
 * names.
 */
export function passwordRefusalInWords(
  request: Request,
  refusal: EndpointResult,
  which: PasswordRefusal,
  limit?: number,
): EndpointResult {
  const locale = pickSentenceLocale(
    [preferredLocaleFromHeader(request.headers.get('accept-language'))],
    PASSWORD_REFUSAL_LOCALES,
  );
  const userMessage = PASSWORD_REFUSAL_COPY[locale][which].replace(LIMIT, String(limit));
  const error = { ...refusal.body.error!, userMessage };
  return { status: refusal.status, body: { ...refusal.body, error } };
}
