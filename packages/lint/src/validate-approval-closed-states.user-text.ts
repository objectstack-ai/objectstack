// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences of `validate-approval-closed-states.ts`'s
 * `approval-closed-state-gap` findings, in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`). The finding mechanism
 * and the locale ladder are `finding-user-text.ts`'s; this file is the rule's
 * own half of it.
 *
 * Who reads these: the person who published a flow or an object in Studio, or
 * an AI author reading its draft's verdict, in their own language. Each
 * sentence is the one an approval's first request is refused with for the
 * same gap (`@objectstack/plugin-approvals`, `translations/messages.ts`, the
 * `approvalOpening*` keys), so the author is told at publish exactly what the
 * submitter would have been told later. The two catalogs hold the same words;
 * the judge behind them is one (`@objectstack/metadata-core`,
 * `approval-opening.ts`).
 *
 * The entry reads the finding's `userTextParams`: `kind` (the gap kind, one
 * of the nine below) and the names that kind carries (`flow`, `step`, `node`,
 * `type`, `object`, `field`, `value`, `rule`, `other`).
 */

import type { UserTextCatalog, UserTextParams } from './finding-user-text.js';
import { APPROVAL_CLOSED_STATE_GAP } from './validate-approval-closed-states.js';

type Kind =
  | 'no_pending_option'
  | 'closes_in_flight'
  | 'state_machine_no_pending'
  | 'readonly_when'
  | 'option_visible_when'
  | 'other_field'
  | 'no_field'
  | 'pause_between_steps'
  | 'map_with_approval';

/** Each gap kind's sentence per locale, with `{{name}}` holes for the finding's params. */
const SENTENCES: Readonly<Record<string, Readonly<Record<Kind, string>>>> = {
  en: {
    no_pending_option: "Field {{field}} of {{object}} (step {{step}} of flow {{flow}}) does not declare the value pending; add it to the field's options.",
    closes_in_flight: "{{object}} closes on {{value}} of field {{field}} (step {{step}} of flow {{flow}}), a status of an approval in progress; remove {{value}} from the object's closedStates.",
    state_machine_no_pending: "The state_machine rule {{rule}} on field {{field}} of {{object}} (step {{step}} of flow {{flow}}) declares the moves out of {{value}} without pending; add pending to them.",
    readonly_when: "Field {{field}} of {{object}} (step {{step}} of flow {{flow}}) carries a readonlyWhen; remove it.",
    option_visible_when: "The option {{value}} of field {{field}} of {{object}} (step {{step}} of flow {{flow}}) carries a visibleWhen; remove it.",
    other_field: "Step {{step}} of flow {{flow}} can act on {{object}} but mirrors onto field {{other}}; every step that can act on {{object}} must mirror onto {{field}}.",
    no_field: "Step {{step}} of flow {{flow}} can act on {{object}} but names no approval status field; every step that can act on {{object}} must mirror onto {{field}}.",
    pause_between_steps: "Node {{node}} ({{type}}) of flow {{flow}} can pause the run between two approval steps of {{object}}; move it before the first step or after the last.",
    map_with_approval: "The map node {{node}} of flow {{flow}} runs an approval step for each item, and the node does not show that no item is a record; an approval of another record would hold {{object}} between two steps.",
  },
  'zh-Hans': {
    no_pending_option: "{{object}} 的字段 {{field}}（流程 {{flow}} 的步骤 {{step}}）没有声明值 pending；请把它加入该字段的选项。",
    closes_in_flight: "{{object}} 在字段 {{field}} 的 {{value}} 上关闭（流程 {{flow}} 的步骤 {{step}}），而这是审批进行中的状态；请把 {{value}} 从对象的 closedStates 中去掉。",
    state_machine_no_pending: "{{object}} 字段 {{field}} 上的 state_machine 规则 {{rule}}（流程 {{flow}} 的步骤 {{step}}）声明了从 {{value}} 出发的转移，但其中没有 pending；请加上 pending。",
    readonly_when: "{{object}} 的字段 {{field}}（流程 {{flow}} 的步骤 {{step}}）带有 readonlyWhen；请去掉它。",
    option_visible_when: "{{object}} 字段 {{field}} 的选项 {{value}}（流程 {{flow}} 的步骤 {{step}}）带有 visibleWhen；请去掉它。",
    other_field: "流程 {{flow}} 的步骤 {{step}} 可以作用于 {{object}}，却把状态写到字段 {{other}}；凡是能作用于 {{object}} 的步骤都必须写到 {{field}}。",
    no_field: "流程 {{flow}} 的步骤 {{step}} 可以作用于 {{object}}，却没有指定审批状态字段；凡是能作用于 {{object}} 的步骤都必须写到 {{field}}。",
    pause_between_steps: "流程 {{flow}} 的节点 {{node}}（{{type}}）可能在 {{object}} 的两个审批步骤之间暂停运行；请把它移到第一步之前或最后一步之后。",
    map_with_approval: "流程 {{flow}} 的 map 节点 {{node}} 为每一项运行一个审批步骤，而该节点无法表明所有项都不是记录；另一条记录的审批会让 {{object}} 停在两个步骤之间。",
  },
  'zh-Hant': {
    no_pending_option: "{{object}} 的欄位 {{field}}（流程 {{flow}} 的步驟 {{step}}）沒有宣告值 pending；請把它加入該欄位的選項。",
    closes_in_flight: "{{object}} 在欄位 {{field}} 的 {{value}} 上關閉（流程 {{flow}} 的步驟 {{step}}），而這是核准進行中的狀態；請把 {{value}} 從物件的 closedStates 中移除。",
    state_machine_no_pending: "{{object}} 欄位 {{field}} 上的 state_machine 規則 {{rule}}（流程 {{flow}} 的步驟 {{step}}）宣告了從 {{value}} 出發的轉移，但其中沒有 pending；請加上 pending。",
    readonly_when: "{{object}} 的欄位 {{field}}（流程 {{flow}} 的步驟 {{step}}）帶有 readonlyWhen；請移除它。",
    option_visible_when: "{{object}} 欄位 {{field}} 的選項 {{value}}（流程 {{flow}} 的步驟 {{step}}）帶有 visibleWhen；請移除它。",
    other_field: "流程 {{flow}} 的步驟 {{step}} 可以作用於 {{object}}，卻把狀態寫到欄位 {{other}}；凡是能作用於 {{object}} 的步驟都必須寫到 {{field}}。",
    no_field: "流程 {{flow}} 的步驟 {{step}} 可以作用於 {{object}}，卻沒有指定核准狀態欄位；凡是能作用於 {{object}} 的步驟都必須寫到 {{field}}。",
    pause_between_steps: "流程 {{flow}} 的節點 {{node}}（{{type}}）可能在 {{object}} 的兩個核准步驟之間暫停執行；請把它移到第一步之前或最後一步之後。",
    map_with_approval: "流程 {{flow}} 的 map 節點 {{node}} 為每一項執行一個核准步驟，而該節點無法表明所有項目都不是記錄；另一筆記錄的核准會讓 {{object}} 停在兩個步驟之間。",
  },
  es: {
    no_pending_option: "El campo {{field}} de {{object}} (paso {{step}} del flujo {{flow}}) no declara el valor pending; añádalo a las opciones del campo.",
    closes_in_flight: "{{object}} se cierra en {{value}} del campo {{field}} (paso {{step}} del flujo {{flow}}), un estado de una aprobación en curso; quite {{value}} de los closedStates del objeto.",
    state_machine_no_pending: "La regla state_machine {{rule}} del campo {{field}} de {{object}} (paso {{step}} del flujo {{flow}}) declara las transiciones desde {{value}} sin pending; añada pending.",
    readonly_when: "El campo {{field}} de {{object}} (paso {{step}} del flujo {{flow}}) tiene un readonlyWhen; quítelo.",
    option_visible_when: "La opción {{value}} del campo {{field}} de {{object}} (paso {{step}} del flujo {{flow}}) tiene un visibleWhen; quítelo.",
    other_field: "El paso {{step}} del flujo {{flow}} puede actuar sobre {{object}} pero escribe en el campo {{other}}; todo paso que pueda actuar sobre {{object}} debe escribir en {{field}}.",
    no_field: "El paso {{step}} del flujo {{flow}} puede actuar sobre {{object}} pero no nombra ningún campo de estado de aprobación; todo paso que pueda actuar sobre {{object}} debe escribir en {{field}}.",
    pause_between_steps: "El nodo {{node}} ({{type}}) del flujo {{flow}} puede pausar la ejecución entre dos pasos de aprobación de {{object}}; muévalo antes del primer paso o después del último.",
    map_with_approval: "El nodo map {{node}} del flujo {{flow}} ejecuta un paso de aprobación por cada elemento, y el nodo no muestra que ningún elemento sea un registro; la aprobación de otro registro retendría {{object}} entre dos pasos.",
  },
  ar: {
    no_pending_option: "الحقل {{field}} في {{object}} (الخطوة {{step}} من التدفق {{flow}}) لا يصرّح بالقيمة pending؛ أضفها إلى خيارات الحقل.",
    closes_in_flight: "يُغلَق {{object}} على القيمة {{value}} من الحقل {{field}} (الخطوة {{step}} من التدفق {{flow}})، وهي حالة موافقة جارية؛ أزل {{value}} من closedStates للكائن.",
    state_machine_no_pending: "قاعدة state_machine {{rule}} على الحقل {{field}} في {{object}} (الخطوة {{step}} من التدفق {{flow}}) تصرّح بالانتقالات من {{value}} دون pending؛ أضف pending.",
    readonly_when: "الحقل {{field}} في {{object}} (الخطوة {{step}} من التدفق {{flow}}) يحمل readonlyWhen؛ أزله.",
    option_visible_when: "الخيار {{value}} من الحقل {{field}} في {{object}} (الخطوة {{step}} من التدفق {{flow}}) يحمل visibleWhen؛ أزله.",
    other_field: "الخطوة {{step}} من التدفق {{flow}} يمكنها أن تعمل على {{object}} لكنها تكتب الحالة في الحقل {{other}}؛ يجب أن تكتب كل خطوة يمكنها العمل على {{object}} في {{field}}.",
    no_field: "الخطوة {{step}} من التدفق {{flow}} يمكنها أن تعمل على {{object}} لكنها لا تسمّي حقلًا لحالة الموافقة؛ يجب أن تكتب كل خطوة يمكنها العمل على {{object}} في {{field}}.",
    pause_between_steps: "العقدة {{node}} ({{type}}) في التدفق {{flow}} قد توقف التشغيل مؤقتًا بين خطوتَي موافقة على {{object}}؛ انقلها قبل الخطوة الأولى أو بعد الأخيرة.",
    map_with_approval: "عقدة map {{node}} في التدفق {{flow}} تشغّل خطوة موافقة لكل عنصر، والعقدة لا تُظهر أن أي عنصر ليس سجلًا؛ موافقة سجل آخر ستحتجز {{object}} بين خطوتين.",
  },
  fr: {
    no_pending_option: "Le champ {{field}} de {{object}} (étape {{step}} du flux {{flow}}) ne déclare pas la valeur pending ; ajoutez-la aux options du champ.",
    closes_in_flight: "{{object}} se ferme sur {{value}} du champ {{field}} (étape {{step}} du flux {{flow}}), un statut d'approbation en cours ; retirez {{value}} des closedStates de l'objet.",
    state_machine_no_pending: "La règle state_machine {{rule}} du champ {{field}} de {{object}} (étape {{step}} du flux {{flow}}) déclare les transitions depuis {{value}} sans pending ; ajoutez pending.",
    readonly_when: "Le champ {{field}} de {{object}} (étape {{step}} du flux {{flow}}) porte un readonlyWhen ; retirez-le.",
    option_visible_when: "L'option {{value}} du champ {{field}} de {{object}} (étape {{step}} du flux {{flow}}) porte un visibleWhen ; retirez-le.",
    other_field: "L'étape {{step}} du flux {{flow}} peut agir sur {{object}} mais écrit dans le champ {{other}} ; toute étape qui peut agir sur {{object}} doit écrire dans {{field}}.",
    no_field: "L'étape {{step}} du flux {{flow}} peut agir sur {{object}} mais ne nomme aucun champ de statut d'approbation ; toute étape qui peut agir sur {{object}} doit écrire dans {{field}}.",
    pause_between_steps: "Le nœud {{node}} ({{type}}) du flux {{flow}} peut mettre l'exécution en pause entre deux étapes d'approbation de {{object}} ; placez-le avant la première étape ou après la dernière.",
    map_with_approval: "Le nœud map {{node}} du flux {{flow}} exécute une étape d'approbation pour chaque élément, et le nœud ne montre pas qu'aucun élément n'est un enregistrement ; l'approbation d'un autre enregistrement retiendrait {{object}} entre deux étapes.",
  },
  'pt-BR': {
    no_pending_option: "O campo {{field}} de {{object}} (etapa {{step}} do fluxo {{flow}}) não declara o valor pending; adicione-o às opções do campo.",
    closes_in_flight: "{{object}} é fechado em {{value}} do campo {{field}} (etapa {{step}} do fluxo {{flow}}), um status de aprovação em andamento; remova {{value}} dos closedStates do objeto.",
    state_machine_no_pending: "A regra state_machine {{rule}} no campo {{field}} de {{object}} (etapa {{step}} do fluxo {{flow}}) declara as transições a partir de {{value}} sem pending; adicione pending.",
    readonly_when: "O campo {{field}} de {{object}} (etapa {{step}} do fluxo {{flow}}) tem um readonlyWhen; remova-o.",
    option_visible_when: "A opção {{value}} do campo {{field}} de {{object}} (etapa {{step}} do fluxo {{flow}}) tem um visibleWhen; remova-o.",
    other_field: "A etapa {{step}} do fluxo {{flow}} pode agir sobre {{object}}, mas grava no campo {{other}}; toda etapa que pode agir sobre {{object}} deve gravar em {{field}}.",
    no_field: "A etapa {{step}} do fluxo {{flow}} pode agir sobre {{object}}, mas não indica nenhum campo de status de aprovação; toda etapa que pode agir sobre {{object}} deve gravar em {{field}}.",
    pause_between_steps: "O nó {{node}} ({{type}}) do fluxo {{flow}} pode pausar a execução entre duas etapas de aprovação de {{object}}; mova-o para antes da primeira etapa ou depois da última.",
    map_with_approval: "O nó map {{node}} do fluxo {{flow}} executa uma etapa de aprovação para cada item, e o nó não mostra que nenhum item é um registro; a aprovação de outro registro reteria {{object}} entre duas etapas.",
  },
  ru: {
    no_pending_option: "Поле {{field}} объекта {{object}} (шаг {{step}} процесса {{flow}}) не объявляет значение pending; добавьте его в варианты поля.",
    closes_in_flight: "{{object}} закрывается на значении {{value}} поля {{field}} (шаг {{step}} процесса {{flow}}), а это статус идущего согласования; уберите {{value}} из closedStates объекта.",
    state_machine_no_pending: "Правило state_machine {{rule}} на поле {{field}} объекта {{object}} (шаг {{step}} процесса {{flow}}) объявляет переходы из {{value}} без pending; добавьте pending.",
    readonly_when: "Поле {{field}} объекта {{object}} (шаг {{step}} процесса {{flow}}) имеет readonlyWhen; уберите его.",
    option_visible_when: "Вариант {{value}} поля {{field}} объекта {{object}} (шаг {{step}} процесса {{flow}}) имеет visibleWhen; уберите его.",
    other_field: "Шаг {{step}} процесса {{flow}} может действовать на {{object}}, но записывает статус в поле {{other}}; каждый шаг, который может действовать на {{object}}, должен записывать в {{field}}.",
    no_field: "Шаг {{step}} процесса {{flow}} может действовать на {{object}}, но не называет поле статуса согласования; каждый шаг, который может действовать на {{object}}, должен записывать в {{field}}.",
    pause_between_steps: "Узел {{node}} ({{type}}) процесса {{flow}} может приостановить выполнение между двумя шагами согласования {{object}}; перенесите его до первого шага или после последнего.",
    map_with_approval: "Узел map {{node}} процесса {{flow}} запускает шаг согласования для каждого элемента, и узел не показывает, что ни один элемент не является записью; согласование другой записи задержит {{object}} между двумя шагами.",
  },
  de: {
    no_pending_option: "Das Feld {{field}} von {{object}} (Schritt {{step}} des Flows {{flow}}) deklariert den Wert pending nicht; fügen Sie ihn den Optionen des Feldes hinzu.",
    closes_in_flight: "{{object}} schließt auf {{value}} des Feldes {{field}} (Schritt {{step}} des Flows {{flow}}), einem Status einer laufenden Genehmigung; entfernen Sie {{value}} aus den closedStates des Objekts.",
    state_machine_no_pending: "Die state_machine-Regel {{rule}} auf dem Feld {{field}} von {{object}} (Schritt {{step}} des Flows {{flow}}) deklariert die Übergänge aus {{value}} ohne pending; fügen Sie pending hinzu.",
    readonly_when: "Das Feld {{field}} von {{object}} (Schritt {{step}} des Flows {{flow}}) trägt ein readonlyWhen; entfernen Sie es.",
    option_visible_when: "Die Option {{value}} des Feldes {{field}} von {{object}} (Schritt {{step}} des Flows {{flow}}) trägt ein visibleWhen; entfernen Sie es.",
    other_field: "Schritt {{step}} des Flows {{flow}} kann auf {{object}} wirken, schreibt aber in das Feld {{other}}; jeder Schritt, der auf {{object}} wirken kann, muss in {{field}} schreiben.",
    no_field: "Schritt {{step}} des Flows {{flow}} kann auf {{object}} wirken, nennt aber kein Genehmigungsstatusfeld; jeder Schritt, der auf {{object}} wirken kann, muss in {{field}} schreiben.",
    pause_between_steps: "Der Knoten {{node}} ({{type}}) des Flows {{flow}} kann den Lauf zwischen zwei Genehmigungsschritten von {{object}} anhalten; verschieben Sie ihn vor den ersten oder hinter den letzten Schritt.",
    map_with_approval: "Der map-Knoten {{node}} des Flows {{flow}} führt für jedes Element einen Genehmigungsschritt aus, und der Knoten zeigt nicht, dass kein Element ein Datensatz ist; die Genehmigung eines anderen Datensatzes würde {{object}} zwischen zwei Schritten festhalten.",
  },
  ja: {
    no_pending_option: "{{object}} のフィールド {{field}}（フロー {{flow}} のステップ {{step}}）は値 pending を宣言していません。フィールドの選択肢に追加してください。",
    closes_in_flight: "{{object}} はフィールド {{field}} の {{value}} でクローズします（フロー {{flow}} のステップ {{step}}）。これは進行中の承認のステータスです。{{value}} をオブジェクトの closedStates から外してください。",
    state_machine_no_pending: "{{object}} のフィールド {{field}} にある state_machine ルール {{rule}}（フロー {{flow}} のステップ {{step}}）は {{value}} からの遷移を宣言していますが、pending が含まれていません。pending を追加してください。",
    readonly_when: "{{object}} のフィールド {{field}}（フロー {{flow}} のステップ {{step}}）に readonlyWhen があります。削除してください。",
    option_visible_when: "{{object}} のフィールド {{field}} の選択肢 {{value}}（フロー {{flow}} のステップ {{step}}）に visibleWhen があります。削除してください。",
    other_field: "フロー {{flow}} のステップ {{step}} は {{object}} に作用できますが、フィールド {{other}} にステータスを書き込みます。{{object}} に作用できるすべてのステップは {{field}} に書き込む必要があります。",
    no_field: "フロー {{flow}} のステップ {{step}} は {{object}} に作用できますが、承認ステータスフィールドを指定していません。{{object}} に作用できるすべてのステップは {{field}} に書き込む必要があります。",
    pause_between_steps: "フロー {{flow}} のノード {{node}}（{{type}}）は {{object}} の二つの承認ステップの間で実行を一時停止する可能性があります。最初のステップの前か最後のステップの後に移動してください。",
    map_with_approval: "フロー {{flow}} の map ノード {{node}} は項目ごとに承認ステップを実行しますが、どの項目もレコードでないことをノードが示していません。別のレコードの承認により {{object}} が二つのステップの間で保留されます。",
  },
  ko: {
    no_pending_option: "{{object}}의 필드 {{field}}(흐름 {{flow}}의 단계 {{step}})는 값 pending을 선언하지 않습니다. 필드의 옵션에 추가하세요.",
    closes_in_flight: "{{object}}는 필드 {{field}}의 {{value}}에서 닫힙니다(흐름 {{flow}}의 단계 {{step}}). 이는 진행 중인 승인의 상태입니다. 개체의 closedStates에서 {{value}}를 제거하세요.",
    state_machine_no_pending: "{{object}}의 필드 {{field}}에 있는 state_machine 규칙 {{rule}}(흐름 {{flow}}의 단계 {{step}})은 {{value}}에서 나가는 전이를 선언하지만 pending이 없습니다. pending을 추가하세요.",
    readonly_when: "{{object}}의 필드 {{field}}(흐름 {{flow}}의 단계 {{step}})에 readonlyWhen이 있습니다. 제거하세요.",
    option_visible_when: "{{object}}의 필드 {{field}}의 옵션 {{value}}(흐름 {{flow}}의 단계 {{step}})에 visibleWhen이 있습니다. 제거하세요.",
    other_field: "흐름 {{flow}}의 단계 {{step}}는 {{object}}에 작용할 수 있지만 필드 {{other}}에 상태를 기록합니다. {{object}}에 작용할 수 있는 모든 단계는 {{field}}에 기록해야 합니다.",
    no_field: "흐름 {{flow}}의 단계 {{step}}는 {{object}}에 작용할 수 있지만 승인 상태 필드를 지정하지 않습니다. {{object}}에 작용할 수 있는 모든 단계는 {{field}}에 기록해야 합니다.",
    pause_between_steps: "흐름 {{flow}}의 노드 {{node}}({{type}})는 {{object}}의 두 승인 단계 사이에서 실행을 일시 중지할 수 있습니다. 첫 단계 앞이나 마지막 단계 뒤로 옮기세요.",
    map_with_approval: "흐름 {{flow}}의 map 노드 {{node}}는 항목마다 승인 단계를 실행하며, 노드는 어떤 항목도 레코드가 아님을 보여 주지 않습니다. 다른 레코드의 승인이 {{object}}를 두 단계 사이에 붙잡아 둘 수 있습니다.",
  },
};

function render(tag: string, p: UserTextParams): string {
  const pack = SENTENCES[tag] ?? SENTENCES.en!;
  const template = pack[p.kind as Kind] ?? SENTENCES.en![p.kind as Kind] ?? '';
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => p[name] ?? '');
}

export const APPROVAL_CLOSED_STATES_USER_TEXT: UserTextCatalog = Object.freeze({
  [APPROVAL_CLOSED_STATE_GAP]: {
    en: (p) => render('en', p),
    'zh-Hans': (p) => render('zh-Hans', p),
    'zh-Hant': (p) => render('zh-Hant', p),
    es: (p) => render('es', p),
    ar: (p) => render('ar', p),
    fr: (p) => render('fr', p),
    'pt-BR': (p) => render('pt-BR', p),
    ru: (p) => render('ru', p),
    de: (p) => render('de', p),
    ja: (p) => render('ja', p),
    ko: (p) => render('ko', p),
  },
});
