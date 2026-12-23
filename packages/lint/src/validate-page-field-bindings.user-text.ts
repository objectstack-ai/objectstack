// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences of the advisories `validate-page-field-bindings.ts`
 * owns, in every platform locale (`PLATFORM_LOCALE_TAGS`,
 * `@objectstack/spec/system`). The finding mechanism and the locale ladder are
 * `finding-user-text.ts`'s; this file is the id owner's half of it, kept beside
 * the rule that declares the ids.
 *
 * Who reads it: the person who saved a page in Studio, in their own language,
 * once the save door composes `RuntimeAuthoringIssueSchema.userMessage` from
 * it. So it says what the page names wrong and the change that fixes it; the
 * developer-facing detail (ADR-0015 injection, `columnMap`) stays in the
 * finding's `message`, `hint` and `os explain` entry.
 *
 * Only the ids' WARNINGS carry `userTextParams`: at `error` the save is refused
 * and the finding is returned as a refusal, with its English `message`.
 *
 * | rule id | params | set at |
 * |---|---|---|
 * | `page-field-unprovisioned` | `page`, `object`, `field` | the page-sort push site in `validate-sortable-fields.ts` |
 * | `page-field-unprovisioned` | the same and `block` | a block's binding, `validate-page-field-bindings.ts` |
 * | `page-field-unknown` | `page`, `block`, `object`, `field` | a block's binding at an advisory grade, the same file |
 * | `page-section-group-unknown` | `page`, `object`, `group` | a `record:details` section, the same file |
 *
 * `block` is the block's type (`object-kanban`), the name the page source gives
 * it. The page and the object are named by their stored labels, falling back to
 * the API name, as `validate-security-posture.user-text.ts` states for every
 * catalogue; the field and the group show the name the page writes.
 * `finding-user-text.pages-forms.test.ts` renders the entries
 * from real findings in every platform locale.
 */

import type { UserTextCatalog, UserTextTemplate } from './finding-user-text.js';
import {
  PAGE_FIELD_UNKNOWN,
  PAGE_FIELD_UNPROVISIONED,
  PAGE_SECTION_GROUP_UNKNOWN,
} from './validate-page-field-bindings.js';

/** `sort` for a page sort, `block` for a block's binding, which carries the block's name. */
const bySite = (sort: UserTextTemplate, block: UserTextTemplate): UserTextTemplate =>
  (p) => (p.block === undefined ? sort(p) : block(p));

export const PAGE_FIELD_BINDINGS_USER_TEXT: UserTextCatalog = Object.freeze({
  [PAGE_FIELD_UNPROVISIONED]: {
    en: bySite(
      (p) =>
        `Page "${p.page}" sorts by "${p.field}", a column that the external object "${p.object}" does not ` +
        `store, so the sort is ignored and the rows appear in no particular order. If the external table has ` +
        `this column, add it to the object's fields; otherwise sort by another field.`,
      (p) =>
        `The block "${p.block}" on page "${p.page}" uses "${p.field}", a column that the external object ` +
        `"${p.object}" does not store, so it is always empty there. If the external table has this column, add it ` +
        `to the object's fields; otherwise use another field.`,
    ),
    'zh-Hans': bySite(
      (p) =>
        `页面“${p.page}”按“${p.field}”排序，但外部对象“${p.object}”并不存储这一列，因此排序会被忽略，` +
        `记录以任意顺序显示。如果外部表确实有这一列，请将它添加到该对象的字段中；否则请按其他字段排序。`,
      (p) =>
        `页面“${p.page}”上的区块“${p.block}”使用了“${p.field}”，但外部对象“${p.object}”并不存储这一列，` +
        `因此它在那里始终为空。如果外部表确实有这一列，请将它添加到该对象的字段中；否则请使用其他字段。`,
    ),
    'zh-Hant': bySite(
      (p) =>
        `頁面「${p.page}」依「${p.field}」排序，但外部物件「${p.object}」並不儲存這一欄，因此排序會被忽略，` +
        `記錄以任意順序顯示。如果外部資料表確實有這一欄，請將它新增到該物件的欄位中；否則請依其他欄位排序。`,
      (p) =>
        `頁面「${p.page}」上的區塊「${p.block}」使用了「${p.field}」，但外部物件「${p.object}」並不儲存這一欄，` +
        `因此它在那裡始終為空。如果外部資料表確實有這一欄，請將它新增到該物件的欄位中；否則請使用其他欄位。`,
    ),
    es: bySite(
      (p) =>
        `La página "${p.page}" ordena por "${p.field}", una columna que el objeto externo "${p.object}" no ` +
        `almacena, así que el orden se ignora y las filas aparecen sin un orden concreto. Si la tabla externa ` +
        `tiene esa columna, agréguela a los campos del objeto; si no, ordene por otro campo.`,
      (p) =>
        `El bloque "${p.block}" de la página "${p.page}" usa "${p.field}", una columna que el objeto externo ` +
        `"${p.object}" no almacena, así que allí siempre está vacía. Si la tabla externa tiene esa columna, ` +
        `agréguela a los campos del objeto; si no, use otro campo.`,
    ),
    ar: bySite(
      (p) =>
        `ترتّب الصفحة "${p.page}" حسب "${p.field}"، وهو عمود لا يخزّنه الكائن الخارجي "${p.object}"، لذلك ` +
        `يتم تجاهل الترتيب وتظهر الصفوف بلا ترتيب محدد. إذا كان الجدول الخارجي يحتوي على هذا العمود، فأضفه ` +
        `إلى حقول الكائن؛ وإلا فرتّب حسب حقل آخر.`,
      (p) =>
        `تستخدم الكتلة "${p.block}" في الصفحة "${p.page}" الحقل "${p.field}"، وهو عمود لا يخزّنه الكائن الخارجي ` +
        `"${p.object}"، لذلك يكون فارغًا دائمًا هناك. إذا كان الجدول الخارجي يحتوي على هذا العمود، فأضفه إلى ` +
        `حقول الكائن؛ وإلا فاستخدم حقلًا آخر.`,
    ),
    fr: bySite(
      (p) =>
        `La page « ${p.page} » trie par « ${p.field} », une colonne que l'objet externe « ${p.object} » ne ` +
        `stocke pas : le tri est donc ignoré et les lignes s'affichent dans un ordre quelconque. Si la table ` +
        `externe possède cette colonne, ajoutez-la aux champs de l'objet ; sinon, triez par un autre champ.`,
      (p) =>
        `Le bloc « ${p.block} » de la page « ${p.page} » utilise « ${p.field} », une colonne que l'objet externe ` +
        `« ${p.object} » ne stocke pas : elle y est donc toujours vide. Si la table externe possède cette colonne, ` +
        `ajoutez-la aux champs de l'objet ; sinon, utilisez un autre champ.`,
    ),
    'pt-BR': bySite(
      (p) =>
        `A página "${p.page}" ordena por "${p.field}", uma coluna que o objeto externo "${p.object}" não ` +
        `armazena, então a ordenação é ignorada e as linhas aparecem sem ordem definida. Se a tabela externa ` +
        `tiver essa coluna, adicione-a aos campos do objeto; caso contrário, ordene por outro campo.`,
      (p) =>
        `O bloco "${p.block}" da página "${p.page}" usa "${p.field}", uma coluna que o objeto externo ` +
        `"${p.object}" não armazena, então ela fica sempre vazia ali. Se a tabela externa tiver essa coluna, ` +
        `adicione-a aos campos do objeto; caso contrário, use outro campo.`,
    ),
    ru: bySite(
      (p) =>
        `Страница «${p.page}» сортирует по «${p.field}» — столбцу, который внешний объект «${p.object}» не ` +
        `хранит, поэтому сортировка игнорируется и строки выводятся в произвольном порядке. Если во внешней ` +
        `таблице есть этот столбец, добавьте его в поля объекта; иначе сортируйте по другому полю.`,
      (p) =>
        `Блок «${p.block}» на странице «${p.page}» использует «${p.field}» — столбец, который внешний объект ` +
        `«${p.object}» не хранит, поэтому там он всегда пуст. Если во внешней таблице есть этот столбец, добавьте ` +
        `его в поля объекта; иначе используйте другое поле.`,
    ),
    de: bySite(
      (p) =>
        `Die Seite „${p.page}“ sortiert nach „${p.field}“, einer Spalte, die das externe Objekt „${p.object}“ ` +
        `nicht speichert. Die Sortierung wird daher ignoriert, und die Zeilen erscheinen in beliebiger ` +
        `Reihenfolge. Wenn die externe Tabelle diese Spalte hat, fügen Sie sie den Feldern des Objekts hinzu; ` +
        `andernfalls sortieren Sie nach einem anderen Feld.`,
      (p) =>
        `Der Block „${p.block}“ auf der Seite „${p.page}“ verwendet „${p.field}“, eine Spalte, die das externe ` +
        `Objekt „${p.object}“ nicht speichert. Sie ist dort daher immer leer. Wenn die externe Tabelle diese Spalte ` +
        `hat, fügen Sie sie den Feldern des Objekts hinzu; andernfalls verwenden Sie ein anderes Feld.`,
    ),
    ja: bySite(
      (p) =>
        `ページ「${p.page}」は「${p.field}」で並べ替えていますが、外部オブジェクト「${p.object}」はこの列を` +
        `保存していないため、並べ替えは無視され、行は不定の順序で表示されます。外部テーブルにこの列がある場合は` +
        `オブジェクトの項目に追加し、ない場合は別の項目で並べ替えてください。`,
      (p) =>
        `ページ「${p.page}」のブロック「${p.block}」は「${p.field}」を使用していますが、外部オブジェクト「${p.object}」は` +
        `この列を保存していないため、そこでは常に空になります。外部テーブルにこの列がある場合はオブジェクトの項目に追加し、` +
        `ない場合は別の項目を使用してください。`,
    ),
    ko: bySite(
      (p) =>
        `페이지 "${p.page}"이(가) "${p.field}" 기준으로 정렬하지만, 외부 개체 "${p.object}"은(는) 이 열을 ` +
        `저장하지 않으므로 정렬이 무시되고 행이 임의의 순서로 표시됩니다. 외부 테이블에 이 열이 있으면 개체의 ` +
        `필드에 추가하고, 없으면 다른 필드로 정렬하세요.`,
      (p) =>
        `페이지 "${p.page}"의 블록 "${p.block}"이(가) "${p.field}"을(를) 사용하지만, 외부 개체 "${p.object}"은(는) ` +
        `이 열을 저장하지 않으므로 그 자리는 항상 비어 있습니다. 외부 테이블에 이 열이 있으면 개체의 필드에 추가하고, ` +
        `없으면 다른 필드를 사용하세요.`,
    ),
  },
  [PAGE_FIELD_UNKNOWN]: {
    en: (p) =>
      `The block "${p.block}" on page "${p.page}" names the field "${p.field}", which object "${p.object}" does ` +
      `not have, so that setting does not work. Correct the field name, or add the field to "${p.object}".`,
    'zh-Hans': (p) =>
      `页面“${p.page}”上的区块“${p.block}”用到了字段“${p.field}”，但对象“${p.object}”没有这个字段，` +
      `因此这项设置不起作用。请更正字段名称，或在“${p.object}”中添加该字段。`,
    'zh-Hant': (p) =>
      `頁面「${p.page}」上的區塊「${p.block}」用到了欄位「${p.field}」，但物件「${p.object}」沒有這個欄位，` +
      `因此這項設定不起作用。請更正欄位名稱，或在「${p.object}」中新增該欄位。`,
    es: (p) =>
      `El bloque "${p.block}" de la página "${p.page}" nombra el campo "${p.field}", que el objeto ` +
      `"${p.object}" no tiene, así que ese ajuste no funciona. Corrija el nombre del campo o agregue el ` +
      `campo a "${p.object}".`,
    ar: (p) =>
      `تذكر الكتلة "${p.block}" في الصفحة "${p.page}" الحقل "${p.field}"، وهو غير موجود في الكائن ` +
      `"${p.object}"، لذلك لا يعمل هذا الإعداد. صحّح اسم الحقل، أو أضف الحقل إلى "${p.object}".`,
    fr: (p) =>
      `Le bloc « ${p.block} » de la page « ${p.page} » cite le champ « ${p.field} », que l'objet ` +
      `« ${p.object} » ne possède pas : ce réglage ne fonctionne donc pas. Corrigez le nom du champ, ou ajoutez ` +
      `ce champ à « ${p.object} ».`,
    'pt-BR': (p) =>
      `O bloco "${p.block}" da página "${p.page}" cita o campo "${p.field}", que o objeto "${p.object}" não ` +
      `tem, então essa configuração não funciona. Corrija o nome do campo ou adicione o campo a ` +
      `"${p.object}".`,
    ru: (p) =>
      `Блок «${p.block}» на странице «${p.page}» указывает поле «${p.field}», которого нет у объекта ` +
      `«${p.object}», поэтому эта настройка не работает. Исправьте имя поля или добавьте это поле в ` +
      `«${p.object}».`,
    de: (p) =>
      `Der Block „${p.block}“ auf der Seite „${p.page}“ nennt das Feld „${p.field}“, das das Objekt ` +
      `„${p.object}“ nicht hat. Diese Einstellung funktioniert daher nicht. Korrigieren Sie den Feldnamen, ` +
      `oder fügen Sie das Feld zu „${p.object}“ hinzu.`,
    ja: (p) =>
      `ページ「${p.page}」のブロック「${p.block}」は項目「${p.field}」を指定していますが、オブジェクト「${p.object}」には` +
      `この項目がないため、この設定は機能しません。項目名を修正するか、「${p.object}」にこの項目を追加してください。`,
    ko: (p) =>
      `페이지 "${p.page}"의 블록 "${p.block}"이(가) 필드 "${p.field}"을(를) 지정하지만 개체 "${p.object}"에는 ` +
      `이 필드가 없으므로 이 설정은 작동하지 않습니다. 필드 이름을 수정하거나 "${p.object}"에 이 필드를 추가하세요.`,
  },
  [PAGE_SECTION_GROUP_UNKNOWN]: {
    en: (p) =>
      `A section of the page "${p.page}" takes its fields from the field group "${p.group}", which ` +
      `object "${p.object}" does not declare, so the section has no fields and does not appear. Correct the ` +
      `group name, or add the group to "${p.object}" and assign fields to it.`,
    'zh-Hans': (p) =>
      `页面“${p.page}”中有一个分区从字段分组“${p.group}”获取字段，但对象“${p.object}”没有声明这个分组，` +
      `因此该分区没有字段，也不会显示。请更正分组名称，或在“${p.object}”中添加该分组并为其分配字段。`,
    'zh-Hant': (p) =>
      `頁面「${p.page}」中有一個區段從欄位分組「${p.group}」取得欄位，但物件「${p.object}」沒有宣告這個分組，` +
      `因此該區段沒有欄位，也不會顯示。請更正分組名稱，或在「${p.object}」中新增該分組並為其指派欄位。`,
    es: (p) =>
      `Una sección de la página "${p.page}" toma sus campos del grupo de campos "${p.group}", que ` +
      `el objeto "${p.object}" no declara, así que la sección no tiene campos y no aparece. Corrija el nombre ` +
      `del grupo, o agregue el grupo a "${p.object}" y asígnele campos.`,
    ar: (p) =>
      `يأخذ قسم في الصفحة "${p.page}" حقوله من مجموعة الحقول "${p.group}"، التي لا يعرّفها ` +
      `الكائن "${p.object}"، لذلك لا يحتوي القسم على أي حقول ولا يظهر. صحّح اسم المجموعة، أو أضف المجموعة ` +
      `إلى "${p.object}" وعيّن لها حقولًا.`,
    fr: (p) =>
      `Une section de la page « ${p.page} » tire ses champs du groupe de champs « ${p.group} », ` +
      `que l'objet « ${p.object} » ne déclare pas : la section n'a donc aucun champ et ne s'affiche pas. ` +
      `Corrigez le nom du groupe, ou ajoutez ce groupe à « ${p.object} » et attribuez-lui des champs.`,
    'pt-BR': (p) =>
      `Uma seção da página "${p.page}" obtém seus campos do grupo de campos "${p.group}", ` +
      `que o objeto "${p.object}" não declara, então a seção não tem campos e não aparece. Corrija o nome do ` +
      `grupo ou adicione o grupo a "${p.object}" e atribua campos a ele.`,
    ru: (p) =>
      `Раздел страницы «${p.page}» берёт поля из группы полей «${p.group}», которую объект ` +
      `«${p.object}» не объявляет, поэтому в разделе нет полей и он не отображается. Исправьте имя группы или ` +
      `добавьте эту группу в «${p.object}» и назначьте ей поля.`,
    de: (p) =>
      `Ein Abschnitt der Seite „${p.page}“ bezieht seine Felder aus der Feldgruppe ` +
      `„${p.group}“, die das Objekt „${p.object}“ nicht deklariert. Der Abschnitt hat daher keine Felder und ` +
      `wird nicht angezeigt. Korrigieren Sie den Gruppennamen, oder fügen Sie die Gruppe zu „${p.object}“ ` +
      `hinzu und ordnen Sie ihr Felder zu.`,
    ja: (p) =>
      `ページ「${p.page}」のセクションが項目グループ「${p.group}」から項目を取得していますが、` +
      `オブジェクト「${p.object}」はこのグループを宣言していないため、セクションに項目がなく表示されません。` +
      `グループ名を修正するか、「${p.object}」にこのグループを追加して項目を割り当ててください。`,
    ko: (p) =>
      `페이지 "${p.page}"에 있는 섹션이 필드 그룹 "${p.group}"에서 필드를 가져오지만, 개체 ` +
      `"${p.object}"은(는) 이 그룹을 선언하지 않으므로 섹션에 필드가 없고 표시되지 않습니다. 그룹 이름을 ` +
      `수정하거나 "${p.object}"에 이 그룹을 추가하고 필드를 할당하세요.`,
  },
});
