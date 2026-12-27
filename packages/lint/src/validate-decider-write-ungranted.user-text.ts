// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-decider-write-ungranted.ts`'s advisory
 * (`flow-decider-write-ungranted`), in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`). The finding mechanism
 * and the locale ladder are `finding-user-text.ts`'s; this file is the rule's
 * own half of it, kept beside the rule so its wording and its translations
 * change together.
 *
 * Who reads it: the person who saved the flow in Studio, or the permission set
 * that takes the right away while a live flow needs it. So it names the step,
 * whose rights it runs with, and the two changes that fix it, the first by the
 * name of its control in the flow editor ("Run as"). The control's words are
 * Studio's, which speaks English and Chinese; the other languages quote the
 * English ones.
 *
 * Params, set in `findingFor`: `flow`, `node`, `object`, `field` (`''` when the
 * whole write is refused), `person` (the label of the position or permission
 * set, `''` for an approver the metadata does not resolve), `step` (the
 * approval's name, `''` for a submitter), and three that pick the wording:
 * `actor` (`approver-position` · `approver-anyone` · `submitter-position` ·
 * `submitter-set`), `verb` (`create` · `edit` · `delete`) and `remedy`
 * (`run-as` · `grant`, the second where a person starts the flow by hand and
 * may not start it elevated).
 */

import type { UserTextCatalog, UserTextParams, UserTextTemplate } from './finding-user-text.js';
import { FLOW_DECIDER_WRITE_UNGRANTED } from './validate-decider-write-ungranted.js';

/** One language's parts, and the sentence they make. */
interface Parts {
  /** Whose rights the step runs with. */
  approver: (step: string, position: string) => string;
  submitter: (person: string, isSet: boolean) => string;
  /** What the step does. */
  create: (object: string) => string;
  edit: (object: string) => string;
  delete: (object: string) => string;
  field: (field: string, object: string) => string;
  sentence: (p: UserTextParams, who: string, does: string) => string;
  runAs: string;
  grant: string;
}

const compose = (parts: Parts): UserTextTemplate => (p) => {
  const who = p.actor!.startsWith('approver')
    ? parts.approver(p.step!, p.person!)
    : parts.submitter(p.person!, p.actor === 'submitter-set');
  const does = p.field
    ? parts.field(p.field, p.object!)
    : parts[p.verb as 'create' | 'edit' | 'delete'](p.object!);
  return parts.sentence(p, who, does) + (p.remedy === 'run-as' ? parts.runAs : parts.grant);
};

export const DECIDER_WRITE_UNGRANTED_USER_TEXT: UserTextCatalog = Object.freeze({
  [FLOW_DECIDER_WRITE_UNGRANTED]: {
    en: compose({
      approver: (step, position) => `the approver of "${step}"` + (position ? ` (position "${position}")` : ''),
      submitter: (person, isSet) => `the person who starts the flow (${isSet ? 'permission set' : 'position'} "${person}")`,
      create: (o) => `creates a "${o}" record`,
      edit: (o) => `edits a "${o}" record`,
      delete: (o) => `deletes a "${o}" record`,
      field: (f, o) => `sets field "${f}" of "${o}"`,
      sentence: (p, who, does) =>
        `Node "${p.node}" in flow "${p.flow}" ${does} with the rights of ${who}, who may not be allowed to do that. ` +
        `The flow then fails at this node. `,
      runAs: `Set the flow's Run as to System, or give them that right in a permission set.`,
      grant: `Give them that right in a permission set.`,
    }),
    'zh-Hans': compose({
      approver: (step, position) => `“${step}”的审批人` + (position ? `（岗位“${position}”）` : ''),
      submitter: (person, isSet) => `发起流程的人（${isSet ? '权限集' : '岗位'}“${person}”）`,
      create: (o) => `新建“${o}”记录`,
      edit: (o) => `修改“${o}”记录`,
      delete: (o) => `删除“${o}”记录`,
      field: (f, o) => `修改“${o}”的字段“${f}”`,
      sentence: (p, who, does) =>
        `流程“${p.flow}”的节点“${p.node}”会以${who}的权限${does}，但对方可能没有这项权限；如果没有，流程会在这个节点失败。`,
      runAs: `请将流程的“运行身份”设为“系统”，或在权限集中为对方开放这项权限。`,
      grant: `请在权限集中为对方开放这项权限。`,
    }),
    'zh-Hant': compose({
      approver: (step, position) => `「${step}」的審批人` + (position ? `（職位「${position}」）` : ''),
      submitter: (person, isSet) => `發起流程的人（${isSet ? '權限集' : '職位'}「${person}」）`,
      create: (o) => `新增「${o}」記錄`,
      edit: (o) => `修改「${o}」記錄`,
      delete: (o) => `刪除「${o}」記錄`,
      field: (f, o) => `修改「${o}」的欄位「${f}」`,
      sentence: (p, who, does) =>
        `流程「${p.flow}」的節點「${p.node}」會以${who}的權限${does}，但對方可能沒有這項權限；如果沒有，流程會在這個節點失敗。`,
      runAs: `請將流程的「執行身分」（Run as）設為「系統」（System），或在權限集中為對方開放這項權限。`,
      grant: `請在權限集中為對方開放這項權限。`,
    }),
    es: compose({
      approver: (step, position) => `quien aprueba "${step}"` + (position ? ` (puesto "${position}")` : ''),
      submitter: (person, isSet) => `quien inicia el flujo (${isSet ? 'conjunto de permisos' : 'puesto'} "${person}")`,
      create: (o) => `crea un registro de "${o}"`,
      edit: (o) => `modifica un registro de "${o}"`,
      delete: (o) => `elimina un registro de "${o}"`,
      field: (f, o) => `modifica el campo "${f}" de "${o}"`,
      sentence: (p, who, does) =>
        `El nodo "${p.node}" del flujo "${p.flow}" ${does} con los permisos de ${who}, que quizá no pueda hacerlo. ` +
        `En ese caso, el flujo falla en este nodo. `,
      runAs: `Cambie "Run as" del flujo a "System", o conceda ese permiso en un conjunto de permisos.`,
      grant: `Conceda ese permiso en un conjunto de permisos.`,
    }),
    ar: compose({
      approver: (step, position) => `الموافق على "${step}"` + (position ? ` (المنصب "${position}")` : ''),
      submitter: (person, isSet) => `الشخص الذي يبدأ التدفق (${isSet ? 'مجموعة الأذونات' : 'المنصب'} "${person}")`,
      create: (o) => `بإنشاء سجل في "${o}"`,
      edit: (o) => `بتعديل سجل في "${o}"`,
      delete: (o) => `بحذف سجل من "${o}"`,
      field: (f, o) => `بتعديل الحقل "${f}" في "${o}"`,
      sentence: (p, who, does) =>
        `تقوم العقدة "${p.node}" في التدفق "${p.flow}" ${does} بصلاحيات ${who}، وقد لا يُسمح له بذلك، فيفشل التدفق عند هذه العقدة. `,
      runAs: `اضبط "Run as" للتدفق على "System"، أو امنحه هذه الصلاحية في مجموعة أذونات.`,
      grant: `امنحه هذه الصلاحية في مجموعة أذونات.`,
    }),
    fr: compose({
      approver: (step, position) => `la personne qui approuve « ${step} »` + (position ? ` (poste « ${position} »)` : ''),
      submitter: (person, isSet) => `la personne qui démarre le flux (${isSet ? 'ensemble d’autorisations' : 'poste'} « ${person} »)`,
      create: (o) => `crée un enregistrement de « ${o} »`,
      edit: (o) => `modifie un enregistrement de « ${o} »`,
      delete: (o) => `supprime un enregistrement de « ${o} »`,
      field: (f, o) => `modifie le champ « ${f} » de « ${o} »`,
      sentence: (p, who, does) =>
        `Le nœud « ${p.node} » du flux « ${p.flow} » ${does} avec les droits de ${who}, qui n’y est peut-être pas ` +
        `autorisée. Le flux échoue alors à ce nœud. `,
      runAs: `Réglez « Run as » du flux sur « System », ou accordez ce droit dans un ensemble d’autorisations.`,
      grant: `Accordez ce droit dans un ensemble d’autorisations.`,
    }),
    'pt-BR': compose({
      approver: (step, position) => `quem aprova "${step}"` + (position ? ` (cargo "${position}")` : ''),
      submitter: (person, isSet) => `quem inicia o fluxo (${isSet ? 'conjunto de permissões' : 'cargo'} "${person}")`,
      create: (o) => `cria um registro de "${o}"`,
      edit: (o) => `altera um registro de "${o}"`,
      delete: (o) => `exclui um registro de "${o}"`,
      field: (f, o) => `altera o campo "${f}" de "${o}"`,
      sentence: (p, who, does) =>
        `O nó "${p.node}" do fluxo "${p.flow}" ${does} com os direitos de ${who}, que talvez não possa fazer isso. ` +
        `Nesse caso, o fluxo falha neste nó. `,
      runAs: `Defina "Run as" do fluxo como "System" ou conceda esse direito em um conjunto de permissões.`,
      grant: `Conceda esse direito em um conjunto de permissões.`,
    }),
    ru: compose({
      approver: (step, position) => `согласующего на шаге «${step}»` + (position ? ` (должность «${position}»)` : ''),
      submitter: (person, isSet) => `того, кто запускает поток (${isSet ? 'набор разрешений' : 'должность'} «${person}»)`,
      create: (o) => `создаёт запись «${o}»`,
      edit: (o) => `изменяет запись «${o}»`,
      delete: (o) => `удаляет запись «${o}»`,
      field: (f, o) => `изменяет поле «${f}» объекта «${o}»`,
      sentence: (p, who, does) =>
        `Узел «${p.node}» потока «${p.flow}» ${does} с правами ${who}, а таких прав у этого человека может не быть. ` +
        `Тогда поток завершится ошибкой на этом узле. `,
      runAs: `Выберите для потока «Run as» — «System» или дайте это право в наборе разрешений.`,
      grant: `Дайте это право в наборе разрешений.`,
    }),
    de: compose({
      approver: (step, position) => `der Person, die „${step}“ genehmigt` + (position ? ` (Position „${position}“)` : ''),
      submitter: (person, isSet) => `der Person, die den Flow startet (${isSet ? 'Berechtigungssatz' : 'Position'} „${person}“)`,
      create: (o) => `erstellt einen Datensatz von „${o}“`,
      edit: (o) => `ändert einen Datensatz von „${o}“`,
      delete: (o) => `löscht einen Datensatz von „${o}“`,
      field: (f, o) => `ändert das Feld „${f}“ von „${o}“`,
      sentence: (p, who, does) =>
        `Der Knoten „${p.node}“ im Flow „${p.flow}“ ${does}, und zwar mit den Rechten ${who}. Möglicherweise darf sie ` +
        `das nicht; dann schlägt der Flow an diesem Knoten fehl. `,
      runAs: `Stellen Sie „Run as“ des Flows auf „System“, oder erteilen Sie dieses Recht in einem Berechtigungssatz.`,
      grant: `Erteilen Sie dieses Recht in einem Berechtigungssatz.`,
    }),
    ja: compose({
      approver: (step, position) => `「${step}」の承認者` + (position ? `（職位「${position}」）` : ''),
      submitter: (person, isSet) => `フローを開始する人（${isSet ? '権限セット' : '職位'}「${person}」）`,
      create: (o) => `「${o}」のレコードを作成します`,
      edit: (o) => `「${o}」のレコードを変更します`,
      delete: (o) => `「${o}」のレコードを削除します`,
      field: (f, o) => `「${o}」の項目「${f}」を変更します`,
      sentence: (p, who, does) =>
        `フロー「${p.flow}」のノード「${p.node}」は、${who}の権限で${does}。その人にこの権限がない場合、フローはこのノードで失敗します。`,
      runAs: `フローの「Run as」を「System」にするか、権限セットでこの権限を付与してください。`,
      grant: `権限セットでこの権限を付与してください。`,
    }),
    ko: compose({
      approver: (step, position) => `"${step}"의 승인자` + (position ? `(직위 "${position}")` : ''),
      submitter: (person, isSet) => `플로우를 시작하는 사람(${isSet ? '권한 집합' : '직위'} "${person}")`,
      create: (o) => `"${o}" 레코드를 만듭니다`,
      edit: (o) => `"${o}" 레코드를 수정합니다`,
      delete: (o) => `"${o}" 레코드를 삭제합니다`,
      field: (f, o) => `"${o}"의 필드 "${f}"을(를) 수정합니다`,
      sentence: (p, who, does) =>
        `플로우 "${p.flow}"의 노드 "${p.node}"은(는) ${who}의 권한으로 ${does}. 그 사람에게 이 권한이 없으면 플로우가 이 노드에서 실패합니다. `,
      runAs: `플로우의 "Run as"를 "System"으로 바꾸거나 권한 집합에서 이 권한을 부여하세요.`,
      grant: `권한 집합에서 이 권한을 부여하세요.`,
    }),
  },
});
