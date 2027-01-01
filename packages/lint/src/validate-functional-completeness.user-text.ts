// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences of `validate-functional-completeness.ts`'s FIELD
 * findings, in every platform locale. The finding mechanism and the locale
 * ladder are `finding-user-text.ts`'s.
 *
 * Who reads them: the person who saved an object in Studio with a field that
 * is missing the one setting it works by. The `message` cites the engine line
 * that skips such a field, which is for a developer; the sentence says what
 * the field will show and what to fill in.
 *
 * Params, for every rule: `object` and `field`, each its label, else its API
 * name. The view and webhook findings carry none and keep their `message`.
 */

import {
  FIELD_CHOICE_WITHOUT_OPTIONS,
  FIELD_FORMULA_WITHOUT_EXPRESSION,
  FIELD_RELATIONSHIP_WITHOUT_REFERENCE,
  FIELD_SUMMARY_WITHOUT_OPERATIONS,
} from '@objectstack/spec/kernel';
import type { UserTextCatalog } from './finding-user-text.js';

export const FUNCTIONAL_COMPLETENESS_USER_TEXT: UserTextCatalog = Object.freeze({
  [FIELD_FORMULA_WITHOUT_EXPRESSION]: {
    en: (p) =>
      `The formula field "${p.field}" on "${p.object}" has no formula, so it is always empty. Write ` +
      `its formula, or change the field type.`,
    'zh-Hans': (p) =>
      `“${p.object}”的公式字段“${p.field}”还没有写公式，所以它的值永远为空。请填写公式，或更改字段类型。`,
    'zh-Hant': (p) =>
      `「${p.object}」的公式欄位「${p.field}」還沒有寫公式，所以它的值永遠為空。請填寫公式，或更改欄位類型。`,
    es: (p) =>
      `El campo de fórmula "${p.field}" de "${p.object}" no tiene fórmula, por lo que siempre está ` +
      `vacío. Escriba la fórmula o cambie el tipo de campo.`,
    ar: (p) =>
      `حقل الصيغة "${p.field}" في "${p.object}" لا يحتوي على صيغة، لذا يبقى فارغاً دائماً. اكتب الصيغة ` +
      `أو غيّر نوع الحقل.`,
    fr: (p) =>
      `Le champ de formule « ${p.field} » de « ${p.object} » n’a pas de formule : il est toujours ` +
      `vide. Saisissez sa formule ou changez le type du champ.`,
    'pt-BR': (p) =>
      `O campo de fórmula "${p.field}" de "${p.object}" não tem fórmula, por isso está sempre vazio. ` +
      `Escreva a fórmula ou altere o tipo do campo.`,
    ru: (p) =>
      `У поля-формулы «${p.field}» объекта «${p.object}» нет формулы, поэтому оно всегда пустое. ` +
      `Введите формулу или измените тип поля.`,
    de: (p) =>
      `Das Formelfeld „${p.field}“ von „${p.object}“ hat keine Formel und ist daher immer leer. Geben ` +
      `Sie die Formel ein, oder ändern Sie den Feldtyp.`,
    ja: (p) =>
      `「${p.object}」の数式フィールド「${p.field}」に数式がないため、値は常に空になります。数式を入力するか、フィールドの型を変更してください。`,
    ko: (p) =>
      `"${p.object}"의 수식 필드 "${p.field}"에 수식이 없어 값이 항상 비어 있습니다. 수식을 입력하거나 필드 유형을 변경하세요.`,
  },
  [FIELD_SUMMARY_WITHOUT_OPERATIONS]: {
    en: (p) =>
      `The roll-up field "${p.field}" on "${p.object}" does not say what to add up, so it always shows ` +
      `0 or nothing. Choose the child object and the function.`,
    'zh-Hans': (p) =>
      `“${p.object}”的汇总字段“${p.field}”没有设置汇总内容，所以它始终显示 0 或为空。请选择子对象和汇总方式。`,
    'zh-Hant': (p) =>
      `「${p.object}」的彙總欄位「${p.field}」沒有設定彙總內容，所以它始終顯示 0 或為空。請選擇子物件和彙總方式。`,
    es: (p) =>
      `El campo de resumen "${p.field}" de "${p.object}" no indica qué debe resumir, por lo que ` +
      `siempre muestra 0 o nada. Elija el objeto secundario y la función.`,
    ar: (p) =>
      `حقل التجميع "${p.field}" في "${p.object}" لا يحدد ما يجب تجميعه، لذا يعرض دائماً 0 أو لا شيء. ` +
      `اختر الكائن الفرعي والدالة.`,
    fr: (p) =>
      `Le champ de synthèse « ${p.field} » de « ${p.object} » n’indique pas quoi totaliser : il ` +
      `affiche toujours 0 ou rien. Choisissez l’objet enfant et la fonction.`,
    'pt-BR': (p) =>
      `O campo de resumo "${p.field}" de "${p.object}" não indica o que resumir, por isso mostra ` +
      `sempre 0 ou nada. Escolha o objeto filho e a função.`,
    ru: (p) =>
      `Для сводного поля «${p.field}» объекта «${p.object}» не указано, что суммировать, поэтому оно ` +
      `всегда показывает 0 или пусто. Выберите дочерний объект и функцию.`,
    de: (p) =>
      `Für das Zusammenfassungsfeld „${p.field}“ von „${p.object}“ ist nicht festgelegt, was ` +
      `zusammengefasst wird. Es zeigt daher immer 0 oder nichts. Wählen Sie das untergeordnete Objekt ` +
      `und die Funktion.`,
    ja: (p) =>
      `「${p.object}」の集計フィールド「${p.field}」に集計内容が設定されていないため、常に 0 または空になります。子オブジェクトと集計方法を選択してください。`,
    ko: (p) =>
      `"${p.object}"의 요약 필드 "${p.field}"에 요약할 내용이 설정되지 않아 항상 0이거나 비어 있습니다. 하위 개체와 함수를 선택하세요.`,
  },
  [FIELD_RELATIONSHIP_WITHOUT_REFERENCE]: {
    en: (p) =>
      `The field "${p.field}" on "${p.object}" links to other records but names no object to link to. ` +
      `Choose the related object.`,
    'zh-Hans': (p) =>
      `“${p.object}”的字段“${p.field}”用来关联其他记录，但没有指定要关联的对象。请选择关联对象。`,
    'zh-Hant': (p) =>
      `「${p.object}」的欄位「${p.field}」用來關聯其他記錄，但沒有指定要關聯的物件。請選擇關聯物件。`,
    es: (p) =>
      `El campo "${p.field}" de "${p.object}" enlaza con otros registros, pero no indica con qué ` +
      `objeto. Elija el objeto relacionado.`,
    ar: (p) =>
      `يربط الحقل "${p.field}" في "${p.object}" بسجلات أخرى، لكنه لا يحدد الكائن المرتبط. اختر الكائن ` +
      `المرتبط.`,
    fr: (p) =>
      `Le champ « ${p.field} » de « ${p.object} » renvoie à d’autres enregistrements, mais n’indique ` +
      `aucun objet. Choisissez l’objet associé.`,
    'pt-BR': (p) =>
      `O campo "${p.field}" de "${p.object}" se vincula a outros registros, mas não indica a qual ` +
      `objeto. Escolha o objeto relacionado.`,
    ru: (p) =>
      `Поле «${p.field}» объекта «${p.object}» связывает с другими записями, но связанный объект не ` +
      `указан. Выберите связанный объект.`,
    de: (p) =>
      `Das Feld „${p.field}“ von „${p.object}“ verknüpft mit anderen Datensätzen, nennt aber kein ` +
      `Objekt. Wählen Sie das verknüpfte Objekt.`,
    ja: (p) =>
      `「${p.object}」のフィールド「${p.field}」はほかのレコードを参照しますが、参照先のオブジェクトが指定されていません。関連オブジェクトを選択してください。`,
    ko: (p) =>
      `"${p.object}"의 필드 "${p.field}"은(는) 다른 레코드에 연결되지만 연결할 개체가 지정되지 않았습니다. 관련 개체를 선택하세요.`,
  },
  [FIELD_CHOICE_WITHOUT_OPTIONS]: {
    en: (p) =>
      `The choice field "${p.field}" on "${p.object}" has no options, so there is nothing to choose. ` +
      `Add at least one option.`,
    'zh-Hans': (p) =>
      `“${p.object}”的选择字段“${p.field}”没有选项，所以没有内容可选。请至少添加一个选项。`,
    'zh-Hant': (p) =>
      `「${p.object}」的選擇欄位「${p.field}」沒有選項，所以沒有內容可選。請至少新增一個選項。`,
    es: (p) =>
      `El campo de selección "${p.field}" de "${p.object}" no tiene opciones, así que no hay nada que ` +
      `elegir. Agregue al menos una opción.`,
    ar: (p) =>
      `حقل الاختيار "${p.field}" في "${p.object}" لا يحتوي على خيارات، لذا لا يوجد ما يمكن اختياره. ` +
      `أضف خياراً واحداً على الأقل.`,
    fr: (p) =>
      `Le champ de choix « ${p.field} » de « ${p.object} » n’a aucune option : il n’y a rien à ` +
      `choisir. Ajoutez au moins une option.`,
    'pt-BR': (p) =>
      `O campo de escolha "${p.field}" de "${p.object}" não tem opções, então não há nada para ` +
      `escolher. Adicione pelo menos uma opção.`,
    ru: (p) =>
      `У поля выбора «${p.field}» объекта «${p.object}» нет вариантов, поэтому выбирать не из чего. ` +
      `Добавьте хотя бы один вариант.`,
    de: (p) =>
      `Das Auswahlfeld „${p.field}“ von „${p.object}“ hat keine Optionen, es gibt also nichts ` +
      `auszuwählen. Fügen Sie mindestens eine Option hinzu.`,
    ja: (p) =>
      `「${p.object}」の選択フィールド「${p.field}」に選択肢がないため、何も選べません。選択肢を 1 つ以上追加してください。`,
    ko: (p) =>
      `"${p.object}"의 선택 필드 "${p.field}"에 옵션이 없어 선택할 항목이 없습니다. 옵션을 하나 이상 추가하세요.`,
  },
});
