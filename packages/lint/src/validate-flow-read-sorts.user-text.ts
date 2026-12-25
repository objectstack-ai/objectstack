// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-flow-read-sorts.ts`'s advisory finding
 * (`flow-read-sort-field-unprovisioned`), in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`). The finding mechanism
 * and the locale ladder are `finding-user-text.ts`'s; this file is the rule's
 * own half of it, kept beside the rule so its wording and its translations
 * change together.
 *
 * Who reads it: the person who saved a flow in Studio, in their own language,
 * once the save door composes `RuntimeAuthoringIssueSchema.userMessage` from
 * it. The rule's other ids refuse the write (`error`) and carry no params.
 *
 * Params, set at the push site in `validate-flow-read-sorts.ts`: `flow`,
 * `node` (the node's label, as the rule's `where` shows it), `field`, `object`.
 * The flow and the object are named by their stored labels, falling back to
 * the API name where there is no label or it is not a plain string, as
 * `validate-security-posture.user-text.ts` states for every catalogue. The
 * field is a column the platform injects, with no label of its own, so it
 * shows its API name, which is also the name the fix asks the reader to add.
 *
 * `finding-user-text.test.ts` renders it from the rule's real finding in every
 * platform locale.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { FLOW_READ_SORT_FIELD_UNPROVISIONED } from './validate-flow-read-sorts.js';

export const FLOW_READ_SORTS_USER_TEXT: UserTextCatalog = Object.freeze({
  [FLOW_READ_SORT_FIELD_UNPROVISIONED]: {
    en: (p) =>
      `Node "${p.node}" in flow "${p.flow}" sorts by "${p.field}", a system field that external object ` +
      `"${p.object}" has no storage for, so the sort is ignored and records come back in no particular order. If ` +
      `the external table has this column, add "${p.field}" to the object's fields; otherwise sort by another field.`,
    'zh-Hans': (p) =>
      `流程“${p.flow}”的节点“${p.node}”按“${p.field}”排序，这是一个系统字段，而外部对象“${p.object}”没有为它提供存储，` +
      `因此该排序会被忽略，记录以任意顺序返回。如果外部表中有这一列，请把“${p.field}”添加到该对象的字段中；否则请改用其他字段排序。`,
    'zh-Hant': (p) =>
      `流程「${p.flow}」的節點「${p.node}」依「${p.field}」排序，這是一個系統欄位，而外部物件「${p.object}」沒有為它提供儲存，` +
      `因此該排序會被忽略，記錄以任意順序傳回。如果外部資料表中有這一欄，請把「${p.field}」新增到該物件的欄位中；否則請改用其他欄位排序。`,
    es: (p) =>
      `El nodo "${p.node}" del flujo "${p.flow}" ordena por "${p.field}", un campo del sistema para el que el objeto ` +
      `externo "${p.object}" no tiene almacenamiento, así que el orden se ignora y los registros llegan sin un orden ` +
      `concreto. Si la tabla externa tiene esa columna, añada "${p.field}" a los campos del objeto; si no, ordene por ` +
      `otro campo.`,
    ar: (p) =>
      `ترتّب العقدة "${p.node}" في التدفق "${p.flow}" حسب "${p.field}"، وهو حقل نظام لا يملك الكائن الخارجي ` +
      `"${p.object}" تخزينًا له، لذلك يُتجاهل الترتيب وتُعاد السجلات بترتيب عشوائي. إذا كان الجدول الخارجي يحتوي على ` +
      `هذا العمود، فأضف "${p.field}" إلى حقول الكائن؛ وإلا فرتّب حسب حقل آخر.`,
    fr: (p) =>
      `Le nœud « ${p.node} » du flux « ${p.flow} » trie par « ${p.field} », un champ système pour lequel l’objet ` +
      `externe « ${p.object} » n’a pas de stockage : le tri est donc ignoré et les enregistrements arrivent dans un ` +
      `ordre quelconque. Si la table externe possède cette colonne, ajoutez « ${p.field} » aux champs de l’objet ; ` +
      `sinon, triez par un autre champ.`,
    'pt-BR': (p) =>
      `O nó "${p.node}" do fluxo "${p.flow}" ordena por "${p.field}", um campo do sistema para o qual o objeto externo ` +
      `"${p.object}" não tem armazenamento, então a ordenação é ignorada e os registros vêm em ordem aleatória. Se a ` +
      `tabela externa tiver essa coluna, adicione "${p.field}" aos campos do objeto; caso contrário, ordene por outro ` +
      `campo.`,
    ru: (p) =>
      `Узел «${p.node}» потока «${p.flow}» сортирует по «${p.field}» — системному полю, для которого у внешнего объекта ` +
      `«${p.object}» нет хранилища, поэтому сортировка игнорируется и записи приходят в произвольном порядке. Если во ` +
      `внешней таблице есть такой столбец, добавьте «${p.field}» в поля объекта; иначе сортируйте по другому полю.`,
    de: (p) =>
      `Der Knoten „${p.node}“ im Flow „${p.flow}“ sortiert nach „${p.field}“, einem Systemfeld, für das das externe ` +
      `Objekt „${p.object}“ keinen Speicher hat. Die Sortierung wird daher ignoriert, und die Datensätze kommen in ` +
      `beliebiger Reihenfolge. Hat die externe Tabelle diese Spalte, fügen Sie „${p.field}“ zu den Feldern des Objekts ` +
      `hinzu; andernfalls sortieren Sie nach einem anderen Feld.`,
    ja: (p) =>
      `フロー「${p.flow}」のノード「${p.node}」はシステム項目「${p.field}」で並べ替えますが、外部オブジェクト「${p.object}」には` +
      `この項目の保存先がないため、並べ替えは無視され、レコードは順不同で返されます。外部テーブルにこの列がある場合は` +
      `「${p.field}」をオブジェクトの項目に追加し、ない場合は別の項目で並べ替えてください。`,
    ko: (p) =>
      `플로우 "${p.flow}"의 노드 "${p.node}"는 시스템 필드 "${p.field}"(으)로 정렬하지만, 외부 개체 "${p.object}"에는 이 ` +
      `필드의 저장 공간이 없으므로 정렬이 무시되고 레코드가 임의의 순서로 반환됩니다. 외부 테이블에 이 열이 있다면 ` +
      `"${p.field}"을(를) 개체의 필드에 추가하고, 없다면 다른 필드로 정렬하세요.`,
  },
});
