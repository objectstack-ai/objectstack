// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences of `validate-sortable-fields.ts`'s
 * advisories, in every platform locale (`PLATFORM_LOCALE_TAGS`,
 * `@objectstack/spec/system`). The finding mechanism and the locale ladder are
 * `finding-user-text.ts`'s; this file is the rule's own half of it, kept beside
 * the rule so its wording and its translations change together.
 *
 * Who reads it: the person who saved an object's list view, or a standalone
 * list view, or a page, in Studio, in their own language, once the save door composes
 * `RuntimeAuthoringIssueSchema.userMessage` from it. So the sentence says what
 * the list shows and the one change that fixes it, in the console's words
 * (list view, external object, sort, fields, remote table); the developer-facing
 * detail stays in the finding's `message`, `hint` and `os explain` entry.
 *
 * `sort-field-unprovisioned` reaches the publish door on `object` and `view`
 * writes (the reference-integrity suite member `validateSortableFields`), and
 * `sort-field-by-record-id` on those and on `page` writes. Every
 * other id this file emits is an `error`, except the page-sort warning
 * `page-field-unprovisioned`: that id's constant, its other push site and its
 * sentences belong to `validate-page-field-bindings.ts`, so its catalog is that
 * file's (a rule id has one owner): `validate-page-field-bindings.user-text.ts`,
 * which the page-sort push site here (`checkPageSortDeclaration`) feeds.
 *
 * The entry reads the `userTextParams` its finding carries, set at the push
 * site in `checkSortDeclaration` or `recordIdSortFindings`:
 *
 * | rule id | params |
 * |---|---|
 * | `sort-field-unprovisioned` | `object` (the external object), `field` (the injected column the sort names) |
 * | `sort-field-by-record-id` | `object`, `field` (the field that links to another record), `kind` (`groupable` where the view could group by it, else `plain`) |
 *
 * The object is named by its stored label, falling back to its API name, as
 * `validate-security-posture.user-text.ts` states for every catalogue, and
 * so is a field the object declares. A column the platform injects has no
 * label: the sentence shows its API name, the name the reader adds to the
 * object's fields. The second sentence uses the words of the console's own sort
 * panel (`list.sortRelationalPicked`) and names no view or page, because both
 * carry such a sort.
 *
 * `finding-user-text.data-model.test.ts` renders the entry from the rule's
 * real findings in every platform locale.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { SORT_FIELD_BY_RECORD_ID, SORT_FIELD_UNPROVISIONED } from './validate-sortable-fields.js';

export const SORTABLE_FIELDS_USER_TEXT: UserTextCatalog = Object.freeze({
  [SORT_FIELD_UNPROVISIONED]: {
    en: (p) =>
      `A list view of external object "${p.object}" sorts by "${p.field}", a column the platform adds to the ` +
      `object without storing it, so the sort is ignored and records come back in no particular order. If the ` +
      `remote table has "${p.field}", add it to the fields of "${p.object}"; otherwise sort by another field.`,
    'zh-Hans': (p) =>
      `外部对象“${p.object}”的列表视图按“${p.field}”排序，这是平台为该对象添加但并不存储的列，因此该排序会被忽略，` +
      `记录以任意顺序返回。如果远程表中有“${p.field}”，请将其添加到“${p.object}”的字段中；否则请改用其他字段排序。`,
    'zh-Hant': (p) =>
      `外部物件「${p.object}」的列表檢視依「${p.field}」排序，這是平台為該物件新增但並不儲存的欄位，因此該排序會被` +
      `忽略，記錄以任意順序傳回。如果遠端資料表中有「${p.field}」，請將其加入「${p.object}」的欄位；否則請改用其他` +
      `欄位排序。`,
    es: (p) =>
      `Una vista de lista del objeto externo "${p.object}" ordena por "${p.field}", una columna que la plataforma ` +
      `añade al objeto sin almacenarla, así que el orden se ignora y los registros llegan sin un orden concreto. Si ` +
      `la tabla remota tiene "${p.field}", agréguela a los campos de "${p.object}"; de lo contrario, ordene por ` +
      `otro campo.`,
    ar: (p) =>
      `يرتّب عرض قائمة للكائن الخارجي "${p.object}" حسب "${p.field}"، وهو عمود تضيفه المنصة إلى الكائن دون ` +
      `تخزينه، لذا يُتجاهل الترتيب وتُعاد السجلات بترتيب عشوائي. إذا كان الجدول البعيد يحتوي على "${p.field}"، ` +
      `فأضفه إلى حقول "${p.object}"؛ وإلا فرتّب حسب حقل آخر.`,
    fr: (p) =>
      `Une vue de liste de l’objet externe « ${p.object} » trie par « ${p.field} », une colonne que la plateforme ` +
      `ajoute à l’objet sans la stocker : le tri est ignoré et les enregistrements arrivent dans un ordre ` +
      `quelconque. Si la table distante contient « ${p.field} », ajoutez-la aux champs de « ${p.object} » ; sinon, ` +
      `triez par un autre champ.`,
    'pt-BR': (p) =>
      `Uma visualização de lista do objeto externo "${p.object}" ordena por "${p.field}", uma coluna que a ` +
      `plataforma adiciona ao objeto sem armazená-la, então a ordenação é ignorada e os registros vêm em ordem ` +
      `aleatória. Se a tabela remota tiver "${p.field}", adicione-a aos campos de "${p.object}"; caso contrário, ` +
      `ordene por outro campo.`,
    ru: (p) =>
      `Представление списка внешнего объекта «${p.object}» сортирует по «${p.field}» — столбцу, который платформа ` +
      `добавляет к объекту, но не хранит, поэтому сортировка игнорируется и записи приходят в произвольном ` +
      `порядке. Если в удалённой таблице есть «${p.field}», добавьте его в поля «${p.object}»; иначе сортируйте ` +
      `по другому полю.`,
    de: (p) =>
      `Eine Listenansicht des externen Objekts „${p.object}“ sortiert nach „${p.field}“, einer Spalte, die die ` +
      `Plattform dem Objekt hinzufügt, ohne sie zu speichern. Die Sortierung wird daher ignoriert, und die ` +
      `Datensätze kommen in beliebiger Reihenfolge. Wenn die entfernte Tabelle „${p.field}“ enthält, fügen Sie die ` +
      `Spalte den Feldern von „${p.object}“ hinzu; andernfalls sortieren Sie nach einem anderen Feld.`,
    ja: (p) =>
      `外部オブジェクト「${p.object}」のリストビューは「${p.field}」で並べ替えますが、これはプラットフォームが` +
      `オブジェクトに追加するだけで保存しない列のため、並べ替えは無視され、レコードは順不同で返されます。` +
      `リモートテーブルに「${p.field}」がある場合は「${p.object}」のフィールドに追加し、ない場合は別のフィールドで` +
      `並べ替えてください。`,
    ko: (p) =>
      `외부 개체 "${p.object}"의 목록 보기는 "${p.field}"(으)로 정렬하는데, 이는 플랫폼이 개체에 추가하지만 ` +
      `저장하지 않는 열이므로 정렬이 무시되고 레코드가 임의의 순서로 반환됩니다. 원격 테이블에 ` +
      `"${p.field}"이(가) 있으면 "${p.object}"의 필드에 추가하고, 없으면 다른 필드로 정렬하세요.`,
  },
  [SORT_FIELD_BY_RECORD_ID]: {
    en: (p) =>
      `The records of "${p.object}" are sorted by "${p.field}", which links to another record. A linked column sorts ` +
      `by the stored ID, not the name shown, so the order looks random. Sort by another field.` +
      (p.kind === 'groupable' ? ` To keep the records of one "${p.field}" together, group by it instead.` : ''),
    'zh-Hans': (p) =>
      `“${p.object}”的记录按“${p.field}”排序，而该字段关联的是另一条记录。关联列按存储的 ID 排序，而不是显示的名称，` +
      `因此顺序看起来是乱的。请改用其他字段排序。` +
      (p.kind === 'groupable' ? `如果想让同一“${p.field}”的记录排在一起，请改为按它分组。` : ''),
    'zh-Hant': (p) =>
      `「${p.object}」的記錄依「${p.field}」排序，而該欄位關聯的是另一筆記錄。關聯列按儲存的 ID 排序，而不是顯示的` +
      `名稱，因此順序看起來是亂的。請改用其他欄位排序。` +
      (p.kind === 'groupable' ? `如果想讓同一「${p.field}」的記錄排在一起，請改為依它分組。` : ''),
    es: (p) =>
      `Los registros de "${p.object}" se ordenan por "${p.field}", que enlaza con otro registro. Una columna ` +
      `vinculada se ordena por el ID almacenado, no por el nombre mostrado, así que el orden parece aleatorio. ` +
      `Ordene por otro campo.` +
      (p.kind === 'groupable' ? ` Para mantener juntos los registros de un mismo "${p.field}", agrupe por ese campo.` : ''),
    ar: (p) =>
      `تُرتَّب سجلات "${p.object}" حسب "${p.field}"، وهو حقل يرتبط بسجل آخر. يُرتَّب العمود المرتبط حسب المعرّف ` +
      `المخزَّن، لا حسب الاسم المعروض، لذا يبدو الترتيب عشوائيًا. رتّب حسب حقل آخر.` +
      (p.kind === 'groupable' ? ` ولإبقاء سجلات "${p.field}" الواحد معًا، جمّع حسبه بدلًا من ذلك.` : ''),
    fr: (p) =>
      `Les enregistrements de « ${p.object} » sont triés par « ${p.field} », qui renvoie à un autre enregistrement. ` +
      `Une colonne liée est triée par l’ID stocké, et non par le nom affiché : l’ordre paraît aléatoire. Triez par ` +
      `un autre champ.` +
      (p.kind === 'groupable'
        ? ` Pour garder ensemble les enregistrements d’un même « ${p.field} », regroupez plutôt par ce champ.` : ''),
    'pt-BR': (p) =>
      `Os registros de "${p.object}" são ordenados por "${p.field}", que se vincula a outro registro. Uma coluna ` +
      `vinculada é ordenada pelo ID armazenado, não pelo nome exibido, então a ordem parece aleatória. Ordene por ` +
      `outro campo.` +
      (p.kind === 'groupable' ? ` Para manter juntos os registros de um mesmo "${p.field}", agrupe por ele.` : ''),
    ru: (p) =>
      `Записи «${p.object}» сортируются по полю «${p.field}», которое ссылается на другую запись. Связанный столбец ` +
      `сортируется по сохранённому ID, а не по отображаемому имени, поэтому порядок выглядит случайным. ` +
      `Сортируйте по другому полю.` +
      (p.kind === 'groupable' ? ` Чтобы записи с одним значением «${p.field}» стояли рядом, группируйте по нему.` : ''),
    de: (p) =>
      `Die Datensätze von „${p.object}“ werden nach „${p.field}“ sortiert, einem Feld, das auf einen anderen ` +
      `Datensatz verweist. Eine verknüpfte Spalte wird nach der gespeicherten ID sortiert, nicht nach dem ` +
      `angezeigten Namen; die Reihenfolge wirkt daher zufällig. Sortieren Sie nach einem anderen Feld.` +
      (p.kind === 'groupable'
        ? ` Sollen Datensätze mit demselben Wert in „${p.field}“ beisammenstehen, gruppieren Sie danach.` : ''),
    ja: (p) =>
      `「${p.object}」のレコードは、別のレコードにリンクする「${p.field}」で並べ替えられています。リンク列は表示名では` +
      `なく、保存されている ID で並べ替えられるため、順序がばらばらに見えます。別のフィールドで並べ替えてください。` +
      (p.kind === 'groupable' ? `同じ「${p.field}」のレコードをまとめたい場合は、代わりにそのフィールドでグループ化してください。` : ''),
    ko: (p) =>
      `"${p.object}"의 레코드가 다른 레코드로 연결되는 "${p.field}"(으)로 정렬됩니다. 연결된 열은 표시된 이름이 아니라 ` +
      `저장된 ID로 정렬되므로 순서가 뒤섞여 보입니다. 다른 필드로 정렬하세요.` +
      (p.kind === 'groupable' ? ` 같은 "${p.field}"의 레코드를 함께 두려면 대신 그 필드로 그룹화하세요.` : ''),
  },
});
