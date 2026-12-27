// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-form-total-visibility.ts`'s advisory
 * finding, in every platform locale (`PLATFORM_LOCALE_TAGS`,
 * `@objectstack/spec/system`). The finding mechanism and the locale ladder are
 * `finding-user-text.ts`'s; this file is the rule's own half of it.
 *
 * Who reads it: the person who published a page in Studio. It says which total
 * goes stale, whose save does it, and what to use instead. The id reaches the
 * publish door on a `page` write, with the params `page`, `object` (the
 * parent), `total`, `child` and `amount`, each the stored label, falling back
 * to the API name.
 *
 * `validate-form-total-visibility.test.ts` renders the entry from the rule's
 * real finding in every platform locale.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { FORM_TOTAL_AMOUNT_UNREADABLE } from './validate-form-total-visibility.js';

export const FORM_TOTAL_VISIBILITY_USER_TEXT: UserTextCatalog = Object.freeze({
  [FORM_TOTAL_AMOUNT_UNREADABLE]: {
    en: (p) =>
      `Page "${p.page}" adds up "${p.amount}" of "${p.child}" and saves it as "${p.total}" on "${p.object}", but some ` +
      `people who may change those lines may not see that amount. When they save, "${p.total}" keeps its old value. ` +
      `Make "${p.total}" a roll-up summary field, which is right whoever saves if the amount is worked out from the line's own fields, ` +
      `and clear the total field on this page.`,
    'zh-Hans': (p) =>
      `页面“${p.page}”把“${p.child}”的“${p.amount}”加起来，存到“${p.object}”的“${p.total}”，但有些能改明细的人看不到` +
      `这个金额。他们保存后，“${p.total}”还是旧数。请把“${p.total}”改成汇总字段，只要金额是用明细自己的字段算出来的，谁保存都对，并清空这个页面上的合计字段设置。`,
    'zh-Hant': (p) =>
      `頁面「${p.page}」把「${p.child}」的「${p.amount}」加總，存到「${p.object}」的「${p.total}」，但有些能修改明細的人` +
      `看不到這個金額。他們儲存後，「${p.total}」仍是舊數字。請把「${p.total}」改成彙總欄位，只要金額是用明細自己的欄位算出來的，誰儲存都正確，並清空這個頁面上的` +
      `合計欄位設定。`,
    es: (p) =>
      `La página "${p.page}" suma "${p.amount}" de "${p.child}" y lo guarda en "${p.total}" de "${p.object}", pero ` +
      `algunas personas que pueden cambiar esas líneas no pueden ver ese importe. Cuando guardan, "${p.total}" conserva ` +
      `su valor anterior. Convierta "${p.total}" en un campo de resumen, que es correcto guarde quien guarde si el ` +
      `importe se calcula con los campos de la propia línea, y vacíe el campo de total en esta página.`,
    ar: (p) =>
      `تجمع الصفحة "${p.page}" قيم "${p.amount}" من "${p.child}" وتحفظها في "${p.total}" ضمن "${p.object}"، لكن بعض ` +
      `الأشخاص الذين يمكنهم تغيير هذه البنود لا يمكنهم رؤية هذا المبلغ. عندما يحفظون، يحتفظ "${p.total}" بقيمته ` +
      `القديمة. اجعل "${p.total}" حقل ملخص (تجميع)، فهو صحيح أيًا كان من يحفظ ما دام المبلغ يُحسب من حقول البند نفسه، ` +
      `وأفرغ حقل الإجمالي في هذه الصفحة.`,
    fr: (p) =>
      `La page « ${p.page} » additionne « ${p.amount} » de « ${p.child} » et l'enregistre dans « ${p.total} » de ` +
      `« ${p.object} », mais certaines personnes qui peuvent modifier ces lignes ne peuvent pas voir ce montant. ` +
      `Quand elles enregistrent, « ${p.total} » garde son ancienne valeur. Faites de « ${p.total} » un champ de ` +
      `synthèse, juste quelle que soit la personne qui enregistre si le montant est calculé à partir des champs de la ` +
      `ligne elle-même, et videz le champ de total sur cette page.`,
    'pt-BR': (p) =>
      `A página "${p.page}" soma "${p.amount}" de "${p.child}" e salva em "${p.total}" de "${p.object}", mas algumas ` +
      `pessoas que podem alterar essas linhas não podem ver esse valor. Quando elas salvam, "${p.total}" mantém o ` +
      `valor antigo. Transforme "${p.total}" em um campo de resumo, que fica certo seja quem for que salve se o ` +
      `valor for calculado com os campos da própria linha, e limpe o campo de total nesta página.`,
    ru: (p) =>
      `Страница «${p.page}» складывает «${p.amount}» из «${p.child}» и сохраняет в «${p.total}» объекта «${p.object}», ` +
      `но некоторые люди, которые могут менять эти строки, не видят эту сумму. Когда они сохраняют, в «${p.total}» ` +
      `остаётся старое значение. Сделайте «${p.total}» сводным полем: оно верно, кто бы ни сохранял, если сумма ` +
      `вычисляется из полей самой строки. Затем очистите поле итога на этой странице.`,
    de: (p) =>
      `Die Seite „${p.page}“ addiert „${p.amount}“ aus „${p.child}“ und speichert die Summe in „${p.total}“ von ` +
      `„${p.object}“. Einige Personen, die diese Zeilen ändern dürfen, dürfen den Betrag aber nicht sehen. Wenn sie ` +
      `speichern, behält „${p.total}“ den alten Wert. Machen Sie „${p.total}“ zu einem Zusammenfassungsfeld, das ` +
      `unabhängig davon stimmt, wer speichert, solange der Betrag aus den Feldern der Zeile selbst berechnet wird, und leeren Sie das Summenfeld auf dieser Seite.`,
    ja: (p) =>
      `ページ「${p.page}」は「${p.child}」の「${p.amount}」を合計して「${p.object}」の「${p.total}」に保存しますが、` +
      `明細を変更できる人の中に、この金額を見られない人がいます。その人が保存すると「${p.total}」は古い値のままです。` +
      `「${p.total}」を集計項目にすれば、金額が明細自身の項目から計算されるかぎり、誰が保存しても正しくなります。そのうえで、このページの合計項目の設定を空にしてください。`,
    ko: (p) =>
      `페이지 "${p.page}"은(는) "${p.child}"의 "${p.amount}"을(를) 더해 "${p.object}"의 "${p.total}"에 저장하지만, 이 ` +
      `항목을 변경할 수 있는 일부 사용자는 해당 금액을 볼 수 없습니다. 이들이 저장하면 "${p.total}"은(는) 이전 값으로 ` +
      `남습니다. "${p.total}"을(를) 요약 필드로 바꾸면, 금액이 항목 자체의 필드로 계산되는 한 누가 저장해도 정확합니다. 그런 다음 이 페이지의 합계 필드 설정을 비우세요.`,
  },
});
