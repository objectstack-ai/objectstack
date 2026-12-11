// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25015] The sentences this service itself writes into a notification — the
 * catalog entries its renderer (`NotificationTextRenderer`, the
 * `EmitInput.keyedText` path) reads, per recipient and at delivery, in that
 * recipient's language.
 *
 * HAND-AUTHORED, in the shape `@objectstack/plugin-approvals` and
 * `@objectstack/plugin-audit` give their notification sentences: this bundle's
 * `messages` face, loaded into the `i18n` service with the rest of
 * `MessagingTranslations` (ADR-0029 D8), and read by
 * `t('messages.<id>', locale, params)`.
 *
 * Three kinds today: the heading of a digest of two or more items
 * (`digest-render.ts`; a one-item digest carries that item's own title, so
 * this heading is never rendered for fewer than two), the notice a person
 * gets when an administrator removes their Slack link (`slack-links.ts`,
 * holes `{{workspace}}`: the Slack workspace's name), and the refusal a person
 * gets when they confirm a Slack link proposal that no longer holds
 * (`slackLinkProposalOutdated`, answered by the Slack link doors as the
 * envelope's `userMessage` in the caller's language; `en` is its `message`).
 * [#35402] A fourth, produced outside this service: the title a new owner
 * reads when a record (`recordOwnerChangedTitle`) or several
 * (`recordsOwnerChangedTitle`) are handed to them with Change Owner, topic
 * `record.owner_changed` (holes `{{object}}`, the object's label in the
 * recipient's language, and `{{count}}`, two or more). Russian and Arabic word
 * the plural count-neutrally, as a tally after a colon, for the reason below.
 * Beside them, the `recordOwnerChangedTopic…` entries: the name, description
 * and variable descriptions core's `CHANGE_OWNER_NOTIFICATION_TOPIC_DESCRIPTOR`
 * keys for the messaging service's topic registry, which renders them in the
 * reader's language (`notification-topic-registry.ts`).
 * A fifth, also produced outside this service: the title an assignee reads
 * when someone else assigns a task to them (`taskAssignedTitle`, topic
 * `task.assigned`, hole `{{task}}`: the task's title), and the
 * `taskAssignedTopic…` entries platform-objects'
 * `TASK_ASSIGNED_NOTIFICATION_TOPIC_DESCRIPTOR` keys.
 *
 * The `slackLinkRemovedTopic…` entries are not sentences of a notification:
 * they are the name, description and variable descriptions of the topic the
 * Slack link notice is sent under, as this package registers it with its own
 * topic registry (`../slack-links.ts`, `SLACK_LINK_REMOVED_TOPIC_DESCRIPTOR`;
 * ruling 7409753977 on #39412). The English entry is each text's fallback
 * there, so the two cannot drift.
 *
 * ## Keeping the copy honest
 *
 * - Ids are single-segment: both `II18nService` implementations resolve a key
 *   by walking NESTED objects, so an id holding a dot would never resolve. The
 *   `messages` face is shared by every bundle loaded into the service, so an id
 *   names its subject (`notificationDigest…`), never a bare `title`.
 * - `en` IS the literal text. `digest-render.ts` builds the heading a recipient
 *   reads whenever the key cannot be rendered — no `i18n` service, no renderer
 *   composed, no entry in any locale it consults — by interpolating the `en`
 *   entry, so the English is one string whichever path delivered it, and it is
 *   byte for byte the heading every digest carried before it was keyed.
 * - Every locale carries every id with the same `{{holes}}`:
 *   `keyed-notification-text.integration.test.ts` pins both.
 *
 * ## The holes, and why there is no plural form
 *
 *  - `{{count}}` — the number of notifications the digest collapses, two or
 *    more.
 *
 * Neither `II18nService` implementation selects a plural form: `t()`
 * interpolates `{{name}}` holes and nothing else. The count is always two or
 * more, and in most shipped locales every count from two up takes ONE form
 * (en, es-ES, fr, pt-BR, de: the plural; zh-CN, zh-Hant, ja-JP, ko: no plural
 * inflection). Russian and Arabic do vary above two (ru: 2–4 vs 5+; ar: 3–10
 * vs 11+), so their sentences are worded count-neutrally — the number stands
 * after a colon as a tally (`Уведомлений: {{count}}`, `عدد الإشعارات لديك:
 * {{count}}`), which reads correctly for every count without choosing a noun
 * form (#30512). A sentence that cannot be phrased that way needs plural
 * selection in the catalog, which is the `i18n` service's to add, not this
 * bundle's.
 */

import type { TranslationData } from '@objectstack/spec/system';
import { CHANGE_OWNER_NOTIFICATION_TEXT } from '@objectstack/core';
import { TASK_ASSIGNED_NOTIFICATION_TEXT } from '@objectstack/platform-objects';

type Messages = NonNullable<TranslationData['messages']>;

/** The ids, as `en` spells them — every other locale carries exactly these. */
export const enMessages = {
    notificationDigestTitle: 'You have {{count}} notifications',
    slackLinkRemovedTitle: 'Your Slack link was removed',
    slackLinkRemovedBody: 'An administrator removed the link between your account and your Slack user in {{workspace}}. Notifications no longer reach you on Slack; you can connect again from your notification settings.',
    slackLinkProposalOutdated: 'Your email is no longer verified, or is not the email this Slack link was proposed for: ask for a new proposal. Nothing was changed.',
    slackLinkRemovedTopicLabel: 'Slack link removed',
    slackLinkRemovedTopicDescription: 'An administrator removed the link between a person\'s account and their Slack user, alone or by removing the Slack install; the person is told by inbox and email.',
    slackLinkRemovedTopicTitleVariable: 'The notice\'s title, saying the person\'s Slack link was removed',
    slackLinkRemovedTopicBodyVariable: 'The notice\'s text, naming the Slack workspace and saying how to connect again',
    // The topic the Setup in-app message door sends under (`org.announcement`,
    // `../in-app-message-routes.ts`), named and described for an administrator (#40309).
    orgAnnouncementTopicLabel: 'Message from an administrator',
    orgAnnouncementTopicDescription: 'An administrator sent an in-app message from Setup to chosen people or to everyone in the organization.',
    // [#35402] The Change Owner notice's title, produced by `@objectstack/core`
    // (`changeRecordOwner` / `changeRecordsOwner`), and its topic's texts
    // (#39650): core loads no bundle of its own, and the English is core's own
    // literal, so the two cannot drift.
    ...CHANGE_OWNER_NOTIFICATION_TEXT,
    // The assignee's notice when a task is assigned to them, produced by
    // `@objectstack/platform-objects` (the `sys_task` after-write hooks), and
    // its topic's texts (`task.assigned`): the English is that package's own
    // literal, so the two cannot drift.
    ...TASK_ASSIGNED_NOTIFICATION_TEXT,
} as const satisfies Messages;

/** One messaging sentence's id. */
export type MessagingMessageId = keyof typeof enMessages;

type MessagingMessages = Readonly<Record<MessagingMessageId, string>>;

export const zhCNMessages: MessagingMessages = {
    notificationDigestTitle: '您有 {{count}} 条通知',
    slackLinkRemovedTitle: '您的 Slack 关联已被移除',
    slackLinkRemovedBody: '管理员移除了您的账户与 {{workspace}} 中您的 Slack 用户之间的关联。通知将不再通过 Slack 发送给您；您可以在通知设置中重新关联。',
    slackLinkProposalOutdated: '您的邮箱已不再经过验证，或已不是提议此 Slack 关联时使用的邮箱：请重新获取提议。未作任何更改。',
    slackLinkRemovedTopicLabel: 'Slack 关联已移除',
    slackLinkRemovedTopicDescription: '管理员移除了某人账户与其 Slack 用户之间的关联（单独移除，或随 Slack 安装一并移除）；该用户会通过站内通知和邮件收到通知。',
    slackLinkRemovedTopicTitleVariable: '通知标题，说明该用户的 Slack 关联已被移除',
    slackLinkRemovedTopicBodyVariable: '通知正文，写明 Slack 工作区名称以及如何重新关联',
    orgAnnouncementTopicLabel: '管理员消息',
    orgAnnouncementTopicDescription: '管理员在设置中向指定人员或组织内所有人发送了一条站内消息。',
    recordOwnerChangedTitle: '您现在是这条{{object}}记录的负责人',
    recordsOwnerChangedTitle: '您现在是 {{count}} 条{{object}}记录的负责人',
    recordOwnerChangedTopicLabel: '记录移交给新负责人',
    recordOwnerChangedTopicDescription: '有人使用“更改负责人”将一条或多条记录交给某人负责；新负责人会收到通知。',
    recordOwnerChangedTopicTitleVariable: '通知标题：记录所属的对象，多条记录时还包括数量',
    recordOwnerChangedTopicObjectVariable: '记录所属对象的 API 名称',
    recordOwnerChangedTopicRecordIdsVariable: '移交的记录的 ID，以逗号分隔',
    taskAssignedTitle: '您被分配了一项任务：{{task}}',
    taskAssignedTopicLabel: '分配给您的任务',
    taskAssignedTopicDescription: '有人为某人创建了任务，或将任务转交给他；新的负责人会收到通知，自己分配给自己时除外。',
    taskAssignedTopicTitleVariable: '通知标题，写明任务名称',
    taskAssignedTopicTaskTitleVariable: '任务的标题',
    taskAssignedTopicRecordIdVariable: '任务的 ID',
};

export const jaJPMessages: MessagingMessages = {
    notificationDigestTitle: '{{count}} 件の通知があります',
    slackLinkRemovedTitle: 'Slack の連携が解除されました',
    slackLinkRemovedBody: '管理者が、あなたのアカウントと {{workspace}} のあなたの Slack ユーザーとの連携を解除しました。今後、通知は Slack に届きません。通知設定から再度連携できます。',
    slackLinkProposalOutdated: 'メールアドレスが確認済みではなくなったか、この Slack 連携が提案されたときのメールアドレスではありません。新しい提案を取得してください。変更は行われていません。',
    slackLinkRemovedTopicLabel: 'Slack 連携の解除',
    slackLinkRemovedTopicDescription: '管理者がユーザーのアカウントと Slack ユーザーとの連携を解除したとき（個別に、または Slack のインストール削除に伴って）、本人にアプリ内通知とメールで通知されます。',
    slackLinkRemovedTopicTitleVariable: '通知のタイトル（Slack 連携が解除されたことを伝える）',
    slackLinkRemovedTopicBodyVariable: '通知の本文（Slack ワークスペース名と、再度連携する方法を含む）',
    orgAnnouncementTopicLabel: '管理者からのメッセージ',
    orgAnnouncementTopicDescription: '管理者が設定画面から、選択したユーザーまたは組織の全員にアプリ内メッセージを送信しました。',
    recordOwnerChangedTitle: 'この{{object}}レコードの所有者になりました',
    recordsOwnerChangedTitle: '{{count}} 件の{{object}}レコードの所有者になりました',
    recordOwnerChangedTopicLabel: 'レコードの所有者の変更',
    recordOwnerChangedTopicDescription: '誰かが「所有者の変更」で 1 件以上のレコードの所有者を別の人に変更したとき、新しい所有者に通知されます。',
    recordOwnerChangedTopicTitleVariable: '通知のタイトル（レコードのオブジェクトと、複数件の場合はその件数）',
    recordOwnerChangedTopicObjectVariable: 'レコードのオブジェクトの API 名',
    recordOwnerChangedTopicRecordIdsVariable: '引き渡されたレコードの ID（カンマ区切り）',
    taskAssignedTitle: 'タスクが割り当てられました：{{task}}',
    taskAssignedTopicLabel: '自分に割り当てられたタスク',
    taskAssignedTopicDescription: '誰かがある人のためにタスクを作成した、またはタスクをその人に引き渡した場合に、新しい担当者に通知します（自分で自分に割り当てた場合を除く）。',
    taskAssignedTopicTitleVariable: '通知のタイトル（タスク名を含む）',
    taskAssignedTopicTaskTitleVariable: 'タスクのタイトル',
    taskAssignedTopicRecordIdVariable: 'タスクの ID',
};

export const esESMessages: MessagingMessages = {
    notificationDigestTitle: 'Tiene {{count}} notificaciones',
    slackLinkRemovedTitle: 'Se ha eliminado su vínculo con Slack',
    slackLinkRemovedBody: 'Un administrador ha eliminado el vínculo entre su cuenta y su usuario de Slack en {{workspace}}. Las notificaciones ya no le llegarán por Slack; puede volver a conectarse desde la configuración de notificaciones.',
    slackLinkProposalOutdated: 'Su correo electrónico ya no está verificado o no es el correo para el que se propuso este vínculo con Slack: solicite una nueva propuesta. No se ha cambiado nada.',
    slackLinkRemovedTopicLabel: 'Vínculo con Slack eliminado',
    slackLinkRemovedTopicDescription: 'Un administrador eliminó el vínculo entre la cuenta de una persona y su usuario de Slack, por separado o al eliminar la instalación de Slack; se avisa a la persona en la aplicación y por correo.',
    slackLinkRemovedTopicTitleVariable: 'El título del aviso, que indica que se eliminó el vínculo con Slack de la persona',
    slackLinkRemovedTopicBodyVariable: 'El texto del aviso, con el nombre del espacio de trabajo de Slack y cómo volver a conectarse',
    orgAnnouncementTopicLabel: 'Mensaje de un administrador',
    orgAnnouncementTopicDescription: 'Un administrador envió un mensaje en la aplicación desde Configuración a las personas elegidas o a todos los miembros de la organización.',
    recordOwnerChangedTitle: 'Ahora es el propietario de este registro de {{object}}',
    recordsOwnerChangedTitle: 'Ahora es el propietario de {{count}} registros de {{object}}',
    recordOwnerChangedTopicLabel: 'Registro entregado a un nuevo propietario',
    recordOwnerChangedTopicDescription: 'Alguien usó Cambiar propietario para hacer a una persona propietaria de uno o varios registros; se avisa al nuevo propietario.',
    recordOwnerChangedTopicTitleVariable: 'El título del aviso: el objeto de los registros y, si son varios, cuántos',
    recordOwnerChangedTopicObjectVariable: 'El nombre de API del objeto de los registros',
    recordOwnerChangedTopicRecordIdsVariable: 'Los identificadores de los registros entregados, separados por comas',
    taskAssignedTitle: 'Se te ha asignado una tarea: {{task}}',
    taskAssignedTopicLabel: 'Tarea asignada a ti',
    taskAssignedTopicDescription: 'Alguien creó una tarea para una persona o se la entregó; se avisa a la nueva persona asignada, salvo que se la haya asignado a sí misma.',
    taskAssignedTopicTitleVariable: 'El título del aviso, con el nombre de la tarea',
    taskAssignedTopicTaskTitleVariable: 'El título de la tarea',
    taskAssignedTopicRecordIdVariable: 'El identificador de la tarea',
};

export const zhHantMessages: MessagingMessages = {
    notificationDigestTitle: '您有 {{count}} 則通知',
    slackLinkRemovedTitle: '您的 Slack 連結已被移除',
    slackLinkRemovedBody: '管理員移除了您的帳戶與 {{workspace}} 中您的 Slack 使用者之間的連結。通知將不再透過 Slack 傳送給您；您可以在通知設定中重新連結。',
    slackLinkProposalOutdated: '您的電子郵件已不再經過驗證，或已不是提議此 Slack 連結時使用的電子郵件：請重新取得提議。未進行任何變更。',
    slackLinkRemovedTopicLabel: 'Slack 連結已移除',
    slackLinkRemovedTopicDescription: '管理員移除了某人帳戶與其 Slack 使用者之間的連結（單獨移除，或隨 Slack 安裝一併移除）；該使用者會透過站內通知和電子郵件收到通知。',
    slackLinkRemovedTopicTitleVariable: '通知標題，說明該使用者的 Slack 連結已被移除',
    slackLinkRemovedTopicBodyVariable: '通知內文，寫明 Slack 工作區名稱以及如何重新連結',
    orgAnnouncementTopicLabel: '管理員訊息',
    orgAnnouncementTopicDescription: '管理員在設定中向指定人員或組織內所有人傳送了一則站內訊息。',
    recordOwnerChangedTitle: '您現在是這筆{{object}}記錄的負責人',
    recordsOwnerChangedTitle: '您現在是 {{count}} 筆{{object}}記錄的負責人',
    recordOwnerChangedTopicLabel: '記錄移交給新負責人',
    recordOwnerChangedTopicDescription: '有人使用「變更負責人」將一筆或多筆記錄交給某人負責；新負責人會收到通知。',
    recordOwnerChangedTopicTitleVariable: '通知標題：記錄所屬的物件，多筆記錄時還包括數量',
    recordOwnerChangedTopicObjectVariable: '記錄所屬物件的 API 名稱',
    recordOwnerChangedTopicRecordIdsVariable: '移交的記錄的 ID，以逗號分隔',
    taskAssignedTitle: '您被指派了一項任務：{{task}}',
    taskAssignedTopicLabel: '指派給您的任務',
    taskAssignedTopicDescription: '有人為某人建立了任務，或將任務轉交給他；新的負責人會收到通知，自己指派給自己時除外。',
    taskAssignedTopicTitleVariable: '通知標題，寫明任務名稱',
    taskAssignedTopicTaskTitleVariable: '任務的標題',
    taskAssignedTopicRecordIdVariable: '任務的 ID',
};

export const arMessages: MessagingMessages = {
    notificationDigestTitle: 'عدد الإشعارات لديك: {{count}}',
    slackLinkRemovedTitle: 'تمت إزالة ربط Slack الخاص بك',
    slackLinkRemovedBody: 'أزال أحد المسؤولين الربط بين حسابك ومستخدم Slack الخاص بك في {{workspace}}. لن تصلك الإشعارات بعد الآن على Slack؛ ويمكنك الربط مرة أخرى من إعدادات الإشعارات.',
    slackLinkProposalOutdated: 'لم يعد بريدك الإلكتروني موثَّقًا، أو لم يعد البريد الذي اقتُرح له ربط Slack هذا: اطلب اقتراحًا جديدًا. لم يتم تغيير أي شيء.',
    slackLinkRemovedTopicLabel: 'تمت إزالة ربط Slack',
    slackLinkRemovedTopicDescription: 'أزال أحد المسؤولين الربط بين حساب شخص ومستخدم Slack الخاص به، منفردًا أو بإزالة تثبيت Slack؛ ويُبلَّغ الشخص عبر صندوق الوارد والبريد الإلكتروني.',
    slackLinkRemovedTopicTitleVariable: 'عنوان الإشعار، ويفيد بأن ربط Slack الخاص بالشخص قد أُزيل',
    slackLinkRemovedTopicBodyVariable: 'نص الإشعار، ويذكر اسم مساحة عمل Slack وكيفية الربط مرة أخرى',
    orgAnnouncementTopicLabel: 'رسالة من أحد المسؤولين',
    orgAnnouncementTopicDescription: 'أرسل أحد المسؤولين رسالة داخل التطبيق من الإعدادات إلى أشخاص محددين أو إلى جميع أعضاء المؤسسة.',
    recordOwnerChangedTitle: 'أصبحت الآن مالك هذا السجل ({{object}})',
    recordsOwnerChangedTitle: 'السجلات التي أصبحت مالكها ({{object}}): {{count}}',
    recordOwnerChangedTopicLabel: 'تسليم سجل إلى مالك جديد',
    recordOwnerChangedTopicDescription: 'استخدم أحدهم «تغيير المالك» لجعل شخص ما مالكًا لسجل واحد أو أكثر؛ ويتم إشعار المالك الجديد.',
    recordOwnerChangedTopicTitleVariable: 'عنوان الإشعار: كائن السجلات، وعددها عندما تكون أكثر من سجل',
    recordOwnerChangedTopicObjectVariable: 'اسم API لكائن السجلات',
    recordOwnerChangedTopicRecordIdsVariable: 'معرّفات السجلات التي تم تسليمها، مفصولة بفواصل',
    taskAssignedTitle: 'تم إسناد مهمة إليك: {{task}}',
    taskAssignedTopicLabel: 'مهمة مُسندة إليك',
    taskAssignedTopicDescription: 'أنشأ أحدهم مهمة لشخص ما أو سلّمها إليه؛ يتم إبلاغ المُسند إليه الجديد، إلا إذا أسندها إلى نفسه.',
    taskAssignedTopicTitleVariable: 'عنوان الإشعار، ويذكر اسم المهمة',
    taskAssignedTopicTaskTitleVariable: 'عنوان المهمة',
    taskAssignedTopicRecordIdVariable: 'معرّف المهمة',
};

export const frMessages: MessagingMessages = {
    notificationDigestTitle: 'Vous avez {{count}} notifications',
    slackLinkRemovedTitle: 'Votre lien Slack a été supprimé',
    slackLinkRemovedBody: 'Un administrateur a supprimé le lien entre votre compte et votre utilisateur Slack dans {{workspace}}. Les notifications ne vous parviennent plus sur Slack ; vous pouvez vous reconnecter depuis vos paramètres de notification.',
    slackLinkProposalOutdated: 'Votre adresse e-mail n’est plus vérifiée, ou n’est pas celle pour laquelle ce lien Slack a été proposé : demandez une nouvelle proposition. Rien n’a été modifié.',
    slackLinkRemovedTopicLabel: 'Lien Slack supprimé',
    slackLinkRemovedTopicDescription: 'Un administrateur a supprimé le lien entre le compte d’une personne et son utilisateur Slack, seul ou en supprimant l’installation Slack ; la personne est prévenue dans l’application et par e-mail.',
    slackLinkRemovedTopicTitleVariable: 'Le titre de l’avis, indiquant que le lien Slack de la personne a été supprimé',
    slackLinkRemovedTopicBodyVariable: 'Le texte de l’avis, avec le nom de l’espace de travail Slack et la façon de se reconnecter',
    orgAnnouncementTopicLabel: 'Message d’un administrateur',
    orgAnnouncementTopicDescription: 'Un administrateur a envoyé un message dans l’application depuis Configuration à des personnes choisies ou à toute l’organisation.',
    recordOwnerChangedTitle: 'Vous êtes désormais propriétaire de cet enregistrement {{object}}',
    recordsOwnerChangedTitle: 'Vous êtes désormais propriétaire de {{count}} enregistrements {{object}}',
    recordOwnerChangedTopicLabel: 'Enregistrement confié à un nouveau propriétaire',
    recordOwnerChangedTopicDescription: 'Quelqu’un a utilisé Changer de propriétaire pour rendre une personne propriétaire d’un ou plusieurs enregistrements ; le nouveau propriétaire est prévenu.',
    recordOwnerChangedTopicTitleVariable: 'Le titre de l’avis : l’objet des enregistrements et, s’il y en a plusieurs, leur nombre',
    recordOwnerChangedTopicObjectVariable: 'Le nom d’API de l’objet des enregistrements',
    recordOwnerChangedTopicRecordIdsVariable: 'Les identifiants des enregistrements confiés, séparés par des virgules',
    taskAssignedTitle: 'Une tâche vous a été assignée : {{task}}',
    taskAssignedTopicLabel: 'Tâche qui vous est assignée',
    taskAssignedTopicDescription: 'Quelqu\'un a créé une tâche pour une personne ou la lui a confiée ; la nouvelle personne assignée est prévenue, sauf si elle se l\'est assignée elle-même.',
    taskAssignedTopicTitleVariable: 'Le titre de l\'avis, qui nomme la tâche',
    taskAssignedTopicTaskTitleVariable: 'Le titre de la tâche',
    taskAssignedTopicRecordIdVariable: 'L\'identifiant de la tâche',
};

export const ptBRMessages: MessagingMessages = {
    notificationDigestTitle: 'Você tem {{count}} notificações',
    slackLinkRemovedTitle: 'Seu vínculo com o Slack foi removido',
    slackLinkRemovedBody: 'Um administrador removeu o vínculo entre sua conta e seu usuário do Slack em {{workspace}}. As notificações não chegarão mais a você pelo Slack; você pode se conectar novamente nas configurações de notificação.',
    slackLinkProposalOutdated: 'Seu e-mail não está mais verificado ou não é o e-mail para o qual este vínculo com o Slack foi proposto: solicite uma nova proposta. Nada foi alterado.',
    slackLinkRemovedTopicLabel: 'Vínculo com o Slack removido',
    slackLinkRemovedTopicDescription: 'Um administrador removeu o vínculo entre a conta de uma pessoa e seu usuário do Slack, sozinho ou ao remover a instalação do Slack; a pessoa é avisada no aplicativo e por e-mail.',
    slackLinkRemovedTopicTitleVariable: 'O título do aviso, informando que o vínculo da pessoa com o Slack foi removido',
    slackLinkRemovedTopicBodyVariable: 'O texto do aviso, com o nome do espaço de trabalho do Slack e como se conectar novamente',
    orgAnnouncementTopicLabel: 'Mensagem de um administrador',
    orgAnnouncementTopicDescription: 'Um administrador enviou uma mensagem no aplicativo, em Configuração, para pessoas escolhidas ou para todos da organização.',
    recordOwnerChangedTitle: 'Agora você é o proprietário deste registro de {{object}}',
    recordsOwnerChangedTitle: 'Agora você é o proprietário de {{count}} registros de {{object}}',
    recordOwnerChangedTopicLabel: 'Registro entregue a um novo proprietário',
    recordOwnerChangedTopicDescription: 'Alguém usou Alterar proprietário para tornar uma pessoa proprietária de um ou mais registros; o novo proprietário é avisado.',
    recordOwnerChangedTopicTitleVariable: 'O título do aviso: o objeto dos registros e, quando são vários, quantos',
    recordOwnerChangedTopicObjectVariable: 'O nome de API do objeto dos registros',
    recordOwnerChangedTopicRecordIdsVariable: 'Os IDs dos registros entregues, separados por vírgulas',
    taskAssignedTitle: 'Uma tarefa foi atribuída a você: {{task}}',
    taskAssignedTopicLabel: 'Tarefa atribuída a você',
    taskAssignedTopicDescription: 'Alguém criou uma tarefa para uma pessoa ou a entregou a ela; a nova pessoa responsável é avisada, a menos que tenha atribuído a tarefa a si mesma.',
    taskAssignedTopicTitleVariable: 'O título do aviso, com o nome da tarefa',
    taskAssignedTopicTaskTitleVariable: 'O título da tarefa',
    taskAssignedTopicRecordIdVariable: 'O ID da tarefa',
};

export const ruMessages: MessagingMessages = {
    notificationDigestTitle: 'Уведомлений: {{count}}',
    slackLinkRemovedTitle: 'Ваша привязка к Slack удалена',
    slackLinkRemovedBody: 'Администратор удалил привязку вашей учётной записи к вашему пользователю Slack в {{workspace}}. Уведомления больше не приходят вам в Slack; вы можете подключиться снова в настройках уведомлений.',
    slackLinkProposalOutdated: 'Ваш адрес электронной почты больше не подтверждён или это не тот адрес, для которого была предложена эта привязка к Slack: запросите новое предложение. Ничего не изменено.',
    slackLinkRemovedTopicLabel: 'Привязка к Slack удалена',
    slackLinkRemovedTopicDescription: 'Администратор удалил привязку учётной записи человека к его пользователю Slack — отдельно или вместе с установкой Slack; человек получает уведомление в приложении и по электронной почте.',
    slackLinkRemovedTopicTitleVariable: 'Заголовок уведомления о том, что привязка человека к Slack удалена',
    slackLinkRemovedTopicBodyVariable: 'Текст уведомления с названием рабочего пространства Slack и тем, как подключиться снова',
    orgAnnouncementTopicLabel: 'Сообщение от администратора',
    orgAnnouncementTopicDescription: 'Администратор отправил сообщение в приложении из раздела «Настройка» выбранным людям или всем участникам организации.',
    recordOwnerChangedTitle: 'Теперь вы владелец этой записи ({{object}})',
    recordsOwnerChangedTitle: 'Записи, владельцем которых вы стали ({{object}}): {{count}}',
    recordOwnerChangedTopicLabel: 'Запись передана новому владельцу',
    recordOwnerChangedTopicDescription: 'Кто-то с помощью «Сменить владельца» сделал человека владельцем одной или нескольких записей; новый владелец получает уведомление.',
    recordOwnerChangedTopicTitleVariable: 'Заголовок уведомления: объект записей и, если записей несколько, их количество',
    recordOwnerChangedTopicObjectVariable: 'API-имя объекта записей',
    recordOwnerChangedTopicRecordIdsVariable: 'Идентификаторы переданных записей через запятую',
    taskAssignedTitle: 'Вам назначена задача: {{task}}',
    taskAssignedTopicLabel: 'Задача, назначенная вам',
    taskAssignedTopicDescription: 'Кто-то создал задачу для человека или передал ему задачу; новый исполнитель получает уведомление, если только он не назначил её себе сам.',
    taskAssignedTopicTitleVariable: 'Заголовок уведомления с названием задачи',
    taskAssignedTopicTaskTitleVariable: 'Название задачи',
    taskAssignedTopicRecordIdVariable: 'Идентификатор задачи',
};

export const deMessages: MessagingMessages = {
    notificationDigestTitle: 'Sie haben {{count}} Benachrichtigungen',
    slackLinkRemovedTitle: 'Ihre Slack-Verknüpfung wurde entfernt',
    slackLinkRemovedBody: 'Ein Administrator hat die Verknüpfung zwischen Ihrem Konto und Ihrem Slack-Benutzer in {{workspace}} entfernt. Benachrichtigungen erreichen Sie nicht mehr über Slack; Sie können sich in Ihren Benachrichtigungseinstellungen erneut verbinden.',
    slackLinkProposalOutdated: 'Ihre E-Mail-Adresse ist nicht mehr bestätigt oder nicht die Adresse, für die diese Slack-Verknüpfung vorgeschlagen wurde: Fordern Sie einen neuen Vorschlag an. Es wurde nichts geändert.',
    slackLinkRemovedTopicLabel: 'Slack-Verknüpfung entfernt',
    slackLinkRemovedTopicDescription: 'Ein Administrator hat die Verknüpfung zwischen dem Konto einer Person und ihrem Slack-Benutzer entfernt, einzeln oder mit der Slack-Installation; die Person wird in der App und per E-Mail benachrichtigt.',
    slackLinkRemovedTopicTitleVariable: 'Der Titel der Benachrichtigung, dass die Slack-Verknüpfung der Person entfernt wurde',
    slackLinkRemovedTopicBodyVariable: 'Der Text der Benachrichtigung mit dem Namen des Slack-Workspace und dem Hinweis, wie man sich erneut verbindet',
    orgAnnouncementTopicLabel: 'Nachricht eines Administrators',
    orgAnnouncementTopicDescription: 'Ein Administrator hat über die Einrichtung eine In-App-Nachricht an ausgewählte Personen oder an alle in der Organisation gesendet.',
    recordOwnerChangedTitle: 'Sie sind jetzt Besitzer dieses Datensatzes vom Typ {{object}}',
    recordsOwnerChangedTitle: 'Sie sind jetzt Besitzer von {{count}} Datensätzen vom Typ {{object}}',
    recordOwnerChangedTopicLabel: 'Datensatz an neuen Besitzer übergeben',
    recordOwnerChangedTopicDescription: 'Jemand hat mit „Besitzer ändern“ eine Person zum Besitzer eines oder mehrerer Datensätze gemacht; der neue Besitzer wird benachrichtigt.',
    recordOwnerChangedTopicTitleVariable: 'Der Titel der Benachrichtigung: das Objekt der Datensätze und bei mehreren deren Anzahl',
    recordOwnerChangedTopicObjectVariable: 'Der API-Name des Objekts der Datensätze',
    recordOwnerChangedTopicRecordIdsVariable: 'Die IDs der übergebenen Datensätze, durch Kommas getrennt',
    taskAssignedTitle: 'Ihnen wurde eine Aufgabe zugewiesen: {{task}}',
    taskAssignedTopicLabel: 'Ihnen zugewiesene Aufgabe',
    taskAssignedTopicDescription: 'Jemand hat eine Aufgabe für eine Person angelegt oder ihr übergeben; die neu zugewiesene Person wird benachrichtigt, es sei denn, sie hat sie sich selbst zugewiesen.',
    taskAssignedTopicTitleVariable: 'Der Titel der Benachrichtigung mit dem Namen der Aufgabe',
    taskAssignedTopicTaskTitleVariable: 'Der Titel der Aufgabe',
    taskAssignedTopicRecordIdVariable: 'Die ID der Aufgabe',
};

export const koMessages: MessagingMessages = {
    notificationDigestTitle: '알림이 {{count}}개 있습니다',
    slackLinkRemovedTitle: 'Slack 연결이 해제되었습니다',
    slackLinkRemovedBody: '관리자가 {{workspace}}에서 회원님의 계정과 Slack 사용자 간의 연결을 해제했습니다. 이제 알림이 Slack으로 전송되지 않으며, 알림 설정에서 다시 연결할 수 있습니다.',
    slackLinkProposalOutdated: '이메일이 더 이상 인증된 상태가 아니거나 이 Slack 연결이 제안된 이메일이 아닙니다. 새 제안을 요청하세요. 변경된 내용은 없습니다.',
    slackLinkRemovedTopicLabel: 'Slack 연결 해제',
    slackLinkRemovedTopicDescription: '관리자가 사용자의 계정과 Slack 사용자 간의 연결을 개별적으로 또는 Slack 설치 제거와 함께 해제했습니다. 해당 사용자에게 앱 내 알림과 이메일로 알립니다.',
    slackLinkRemovedTopicTitleVariable: '알림 제목으로, 사용자의 Slack 연결이 해제되었음을 알립니다',
    slackLinkRemovedTopicBodyVariable: '알림 본문으로, Slack 워크스페이스 이름과 다시 연결하는 방법을 담고 있습니다',
    orgAnnouncementTopicLabel: '관리자 메시지',
    orgAnnouncementTopicDescription: '관리자가 설정에서 선택한 사용자 또는 조직의 모든 구성원에게 앱 내 메시지를 보냈습니다.',
    recordOwnerChangedTitle: '이제 이 {{object}} 레코드의 소유자입니다',
    recordsOwnerChangedTitle: '이제 {{count}}개의 {{object}} 레코드의 소유자입니다',
    recordOwnerChangedTopicLabel: '새 소유자에게 넘겨진 레코드',
    recordOwnerChangedTopicDescription: '누군가 소유자 변경으로 한 사람을 하나 이상의 레코드의 소유자로 지정했으며, 새 소유자에게 알림이 전송됩니다.',
    recordOwnerChangedTopicTitleVariable: '알림 제목: 레코드의 개체와, 여러 개인 경우 그 개수',
    recordOwnerChangedTopicObjectVariable: '레코드 개체의 API 이름',
    recordOwnerChangedTopicRecordIdsVariable: '넘겨진 레코드의 ID(쉼표로 구분)',
    taskAssignedTitle: '작업이 할당되었습니다: {{task}}',
    taskAssignedTopicLabel: '나에게 할당된 작업',
    taskAssignedTopicDescription: '누군가 어떤 사람을 위해 작업을 만들었거나 작업을 그 사람에게 넘겼을 때 새 담당자에게 알립니다(스스로 자신에게 할당한 경우 제외).',
    taskAssignedTopicTitleVariable: '작업 이름이 포함된 알림 제목',
    taskAssignedTopicTaskTitleVariable: '작업의 제목',
    taskAssignedTopicRecordIdVariable: '작업의 ID',
};

/** The shipped locales, keyed as the bundle beside this file keys them. */
export type MessagingLocale =
    | 'en' | 'zh-CN' | 'ja-JP' | 'es-ES'
    | 'zh-Hant' | 'ar' | 'fr' | 'pt-BR' | 'ru' | 'de' | 'ko';

export const messagingMessages: Readonly<Record<MessagingLocale, MessagingMessages>> = {
    en: enMessages,
    'zh-CN': zhCNMessages,
    'ja-JP': jaJPMessages,
    'es-ES': esESMessages,
    'zh-Hant': zhHantMessages,
    'ar': arMessages,
    'fr': frMessages,
    'pt-BR': ptBRMessages,
    'ru': ruMessages,
    'de': deMessages,
    'ko': koMessages,
};
