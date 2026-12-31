// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-expressions.ts`'s unknown-field
 * refusal, in every platform locale. The finding mechanism and the locale
 * ladder are `finding-user-text.ts`'s.
 *
 * Who reads it: the person who saved an object in Studio whose formula, rule
 * or condition reads a field the object does not have. The console names the
 * place; the sentence says what is wrong there and what to change.
 *
 * `expression-invalid` covers every refusal of the expression pass. Only the
 * unknown field carries `userTextParams` (`object`: its label, else its API
 * name; `field`: the name as the expression spells it, which is the text the
 * author has to find), so every other refusal keeps its English `message`.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { EXPRESSION_INVALID } from './validate-expressions.js';

export const EXPRESSIONS_USER_TEXT: UserTextCatalog = Object.freeze({
  [EXPRESSION_INVALID]: {
    en: (p) =>
      `The expression reads the field "${p.field}", but the object "${p.object}" has no such field. ` +
      `Use a field the object has, or take it out of the expression.`,
    'zh-Hans': (p) =>
      `表达式用到了字段“${p.field}”，但对象“${p.object}”没有这个字段。请改用该对象已有的字段，或从表达式中去掉它。`,
    'zh-Hant': (p) =>
      `運算式用到了欄位「${p.field}」，但物件「${p.object}」沒有這個欄位。請改用該物件已有的欄位，或從運算式中移除它。`,
    es: (p) =>
      `La expresión lee el campo "${p.field}", pero el objeto "${p.object}" no tiene ese campo. Use un ` +
      `campo que el objeto tenga o quítelo de la expresión.`,
    ar: (p) =>
      `يقرأ التعبير الحقل "${p.field}"، لكن الكائن "${p.object}" لا يحتوي على هذا الحقل. استخدم حقلاً ` +
      `موجوداً في الكائن، أو احذفه من التعبير.`,
    fr: (p) =>
      `L’expression lit le champ « ${p.field} », mais l’objet « ${p.object} » n’a pas ce champ. ` +
      `Utilisez un champ de l’objet, ou retirez-le de l’expression.`,
    'pt-BR': (p) =>
      `A expressão lê o campo "${p.field}", mas o objeto "${p.object}" não tem esse campo. Use um ` +
      `campo que o objeto tenha ou remova-o da expressão.`,
    ru: (p) =>
      `Выражение читает поле «${p.field}», но у объекта «${p.object}» такого поля нет. Используйте ` +
      `существующее поле объекта или уберите это поле из выражения.`,
    de: (p) =>
      `Der Ausdruck liest das Feld „${p.field}“, aber das Objekt „${p.object}“ hat kein solches Feld. ` +
      `Verwenden Sie ein vorhandenes Feld des Objekts, oder entfernen Sie es aus dem Ausdruck.`,
    ja: (p) =>
      `式はフィールド「${p.field}」を参照していますが、オブジェクト「${p.object}」にこのフィールドはありません。オブジェクトにあるフィールドを使うか、式から取り除いてください。`,
    ko: (p) =>
      `식에서 필드 "${p.field}"을(를) 읽지만 개체 "${p.object}"에는 이 필드가 없습니다. 개체에 있는 필드를 사용하거나 식에서 제거하세요.`,
  },
});
