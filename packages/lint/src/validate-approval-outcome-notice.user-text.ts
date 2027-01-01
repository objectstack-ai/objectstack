// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-approval-outcome-notice.ts`'s advisory
 * (`flow-approval-outcome-untold`), in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`). The finding mechanism
 * and the locale ladder are `finding-user-text.ts`'s.
 *
 * Who reads it: the person who saved the flow in Studio. Params, set at the
 * push site: `flow`, `node` (the approval step's label) and `outcome`
 * (`approve` · `reject`), which picks the wording and is the label the step's
 * out-edge carries.
 */

import type { UserTextCatalog, UserTextParams } from './finding-user-text.js';
import { FLOW_APPROVAL_OUTCOME_UNTOLD } from './validate-approval-outcome-notice.js';

/** One language's two words for how the request ended. */
const ended = (p: UserTextParams, approved: string, rejected: string): string => (p.outcome === 'approve' ? approved : rejected);

export const APPROVAL_OUTCOME_NOTICE_USER_TEXT: UserTextCatalog = Object.freeze({
  [FLOW_APPROVAL_OUTCOME_UNTOLD]: {
    en: (p) =>
      `When step "${p.node}" in flow "${p.flow}" is ${ended(p, 'approved', 'rejected')}, nobody tells the person who ` +
      `submitted the request: the step leaves that to the flow, and the flow sends no notice. Add a notify node after ` +
      `the "${p.outcome}" branch, or let the platform tell them.`,
    'zh-Hans': (p) =>
      `流程“${p.flow}”的步骤“${p.node}”${ended(p, '通过', '驳回')}后，没有人通知提交人：该步骤设为由流程通知，但流程没有发送通知。` +
      `请在“${p.outcome}”分支后添加通知节点，或改为由平台通知。`,
    'zh-Hant': (p) =>
      `流程「${p.flow}」的步驟「${p.node}」${ended(p, '核准', '駁回')}後，沒有人通知提交人：該步驟設為由流程通知，但流程沒有傳送通知。` +
      `請在「${p.outcome}」分支後新增通知節點，或改為由平台通知。`,
    es: (p) =>
      `Cuando el paso "${p.node}" del flujo "${p.flow}" se ${ended(p, 'aprueba', 'rechaza')}, nadie avisa a quien envió ` +
      `la solicitud: el paso lo deja en manos del flujo, y el flujo no envía ningún aviso. Añada un nodo de ` +
      `notificación después de la rama "${p.outcome}", o deje que la plataforma avise.`,
    ar: (p) =>
      `عند ${ended(p, 'الموافقة على', 'رفض')} الخطوة "${p.node}" في التدفق "${p.flow}" لا يُبلَّغ مقدّم الطلب: تترك الخطوة ` +
      `الإبلاغ للتدفق، والتدفق لا يرسل أي إشعار. أضف عقدة إشعار بعد الفرع "${p.outcome}"، أو اترك الإبلاغ للمنصة.`,
    fr: (p) =>
      `Lorsque l’étape « ${p.node} » du flux « ${p.flow} » est ${ended(p, 'approuvée', 'rejetée')}, personne n’en informe ` +
      `l’auteur de la demande : l’étape laisse ce soin au flux, et le flux n’envoie aucune notification. Ajoutez un ` +
      `nœud de notification après la branche « ${p.outcome} », ou laissez la plateforme l’informer.`,
    'pt-BR': (p) =>
      `Quando a etapa "${p.node}" do fluxo "${p.flow}" é ${ended(p, 'aprovada', 'rejeitada')}, ninguém avisa quem enviou ` +
      `a solicitação: a etapa deixa isso para o fluxo, e o fluxo não envia nenhum aviso. Adicione um nó de notificação ` +
      `depois da ramificação "${p.outcome}" ou deixe a plataforma avisar.`,
    ru: (p) =>
      `Когда шаг «${p.node}» потока «${p.flow}» ${ended(p, 'согласован', 'отклонён')}, отправителю запроса никто об этом ` +
      `не сообщает: шаг оставляет это потоку, а поток не отправляет уведомление. Добавьте узел уведомления после ветви ` +
      `«${p.outcome}» или поручите уведомление платформе.`,
    de: (p) =>
      `Wenn der Schritt „${p.node}“ im Flow „${p.flow}“ ${ended(p, 'genehmigt', 'abgelehnt')} wird, erfährt die Person, ` +
      `die den Antrag eingereicht hat, nichts davon: Der Schritt überlässt das dem Flow, und der Flow sendet keine ` +
      `Benachrichtigung. Fügen Sie nach dem Zweig „${p.outcome}“ einen Benachrichtigungsknoten hinzu, oder lassen Sie ` +
      `die Plattform benachrichtigen.`,
    ja: (p) =>
      `フロー「${p.flow}」のステップ「${p.node}」が${ended(p, '承認', '却下')}されても、申請者には通知されません。このステップは通知をフローに任せて` +
      `いますが、フローは通知を送信しません。「${p.outcome}」の分岐の後に通知ノードを追加するか、プラットフォームから通知するようにしてください。`,
    ko: (p) =>
      `플로우 "${p.flow}"의 단계 "${p.node}"이(가) ${ended(p, '승인', '반려')}되어도 요청을 제출한 사람에게 알림이 가지 않습니다. 이 단계는 ` +
      `알림을 플로우에 맡기지만 플로우는 알림을 보내지 않습니다. "${p.outcome}" 분기 뒤에 알림 노드를 추가하거나 플랫폼이 알리도록 하세요.`,
  },
});
