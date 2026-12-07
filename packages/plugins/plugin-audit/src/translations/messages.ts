// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Activity summary verb templates (framework#3039).
 *
 * Keys are single-segment on purpose: both i18n implementations (the core
 * memory fallback and service-i18n's FileI18nAdapter) resolve dot-notation
 * keys by walking NESTED objects, so a flat record key containing a dot
 * (`'activity.created'`) would never resolve — `messages.activityCreated`
 * does. Interpolation uses the shared `{{param}}` convention.
 *
 * `activityUpdatedFields` is the update summary that names the changed fields
 * (`{{fields}}` = the locale's list of field labels); `activityMoreFields` is
 * the list's last item when more fields changed than are named (#25787).
 * `activityValueTrue` / `activityValueFalse` word a yes/no field's value inside
 * a field-change summary, for a field that declares no option words of its own.
 *
 * [#36074] `repliedToYourComment` titles the reply notice to a thread's
 * starter, `repliedInYourThread` the one to an earlier replier, and
 * `repliedAnonymous` either when the reply names no author.
 *
 * The `collab…Topic…` entries are the names, descriptions and variable
 * descriptions of the two topics this package registers with the messaging
 * service's topic registry (`../collab-notification-topics.ts`); the English
 * entry is also each text's fallback there.
 */

import type { TranslationData } from '@objectstack/spec/system';

type Messages = NonNullable<TranslationData['messages']>;

export const enMessages: Messages = {
  activityCreated: 'Created {{object}} "{{label}}"',
  activityUpdated: 'Updated {{object}} "{{label}}"',
  activityUpdatedFields: 'Updated {{object}} "{{label}}": {{fields}}',
  activityMoreFields: '{{count}} more',
  activityDeleted: 'Deleted {{object}} "{{label}}"',
  mentionedYou: '{{actor}} mentioned you',
  mentionedYouAnonymous: 'You were mentioned',
  repliedToYourComment: '{{actor}} replied to your comment',
  repliedInYourThread: '{{actor}} replied in a comment thread you are in',
  repliedAnonymous: 'Someone replied to a comment',
  activityValueTrue: 'Yes',
  activityValueFalse: 'No',
  collabMentionTopicLabel: 'Mentioned in a comment',
  collabMentionTopicDescription: 'Someone mentioned a person with @ in a comment on a record; the mentioned person is told.',
  collabReplyTopicLabel: 'Reply in a comment thread',
  collabReplyTopicDescription: 'Someone replied in a comment thread on a record; the people who started or replied in the thread are told.',
  collabTopicTitleVariable: 'The notice\'s title, in the recipient\'s language, naming who wrote the comment',
  collabTopicBodyVariable: 'The start of the comment',
  collabTopicActorNameVariable: 'The name of the person who wrote the comment',
  collabTopicUrlVariable: 'In-app notices only: the link that opens the record at the comment',
  collabTopicMentionUrlVariable: 'E-mails only: the full web address that opens the record at the comment',
};

export const zhCNMessages: Messages = {
  activityCreated: '创建了 {{object}} "{{label}}"',
  activityUpdated: '更新了 {{object}} "{{label}}"',
  activityUpdatedFields: '更新了 {{object}} "{{label}}"：{{fields}}',
  activityMoreFields: '另外 {{count}} 个字段',
  activityDeleted: '删除了 {{object}} "{{label}}"',
  mentionedYou: '{{actor}} 提到了你',
  mentionedYouAnonymous: '有人提到了你',
  repliedToYourComment: '{{actor}} 回复了你的评论',
  repliedInYourThread: '{{actor}} 回复了你参与的评论',
  repliedAnonymous: '有人回复了评论',
  activityValueTrue: '是',
  activityValueFalse: '否',
  collabMentionTopicLabel: '在评论中被提及',
  collabMentionTopicDescription: '有人在记录的评论中用 @ 提到了某人；被提到的人会收到通知。',
  collabReplyTopicLabel: '评论回复',
  collabReplyTopicDescription: '有人在记录的评论中回复；发起该评论或在其中回复过的人会收到通知。',
  collabTopicTitleVariable: '通知标题，使用收件人的语言，写明是谁发表的评论',
  collabTopicBodyVariable: '评论的开头部分',
  collabTopicActorNameVariable: '发表该评论的人的姓名',
  collabTopicUrlVariable: '仅站内通知：打开记录并定位到该评论的链接',
  collabTopicMentionUrlVariable: '仅邮件：打开记录并定位到该评论的完整网址',
};

export const jaJPMessages: Messages = {
  activityCreated: '{{object}}「{{label}}」を作成しました',
  activityUpdated: '{{object}}「{{label}}」を更新しました',
  activityUpdatedFields: '{{object}}「{{label}}」の{{fields}}を更新しました',
  activityMoreFields: 'ほか {{count}} 件',
  activityDeleted: '{{object}}「{{label}}」を削除しました',
  mentionedYou: '{{actor}}さんがあなたをメンションしました',
  mentionedYouAnonymous: 'あなたがメンションされました',
  repliedToYourComment: '{{actor}}さんがあなたのコメントに返信しました',
  repliedInYourThread: '{{actor}}さんがあなたも参加しているコメントに返信しました',
  repliedAnonymous: 'コメントに返信がありました',
  activityValueTrue: 'はい',
  activityValueFalse: 'いいえ',
  collabMentionTopicLabel: 'コメントでのメンション',
  collabMentionTopicDescription: 'レコードのコメントで誰かが @ で人をメンションしたとき、メンションされた人に通知されます。',
  collabReplyTopicLabel: 'コメントへの返信',
  collabReplyTopicDescription: 'レコードのコメントで誰かが返信したとき、そのコメントを始めた人や返信した人に通知されます。',
  collabTopicTitleVariable: '通知のタイトル（受信者の言語で、コメントを書いた人の名前を含む）',
  collabTopicBodyVariable: 'コメントの冒頭',
  collabTopicActorNameVariable: 'コメントを書いた人の名前',
  collabTopicUrlVariable: 'アプリ内通知のみ：レコードを開いてそのコメントを表示するリンク',
  collabTopicMentionUrlVariable: 'メールのみ：レコードを開いてそのコメントを表示する完全な URL',
};

export const esESMessages: Messages = {
  activityCreated: 'Creó {{object}} "{{label}}"',
  activityUpdated: 'Actualizó {{object}} "{{label}}"',
  activityUpdatedFields: 'Actualizó {{object}} "{{label}}": {{fields}}',
  activityMoreFields: '{{count}} más',
  activityDeleted: 'Eliminó {{object}} "{{label}}"',
  mentionedYou: '{{actor}} te mencionó',
  mentionedYouAnonymous: 'Te han mencionado',
  repliedToYourComment: '{{actor}} respondió a tu comentario',
  repliedInYourThread: '{{actor}} respondió en una conversación en la que participas',
  repliedAnonymous: 'Alguien respondió a un comentario',
  activityValueTrue: 'Sí',
  activityValueFalse: 'No',
  collabMentionTopicLabel: 'Mención en un comentario',
  collabMentionTopicDescription: 'Alguien mencionó a una persona con @ en un comentario de un registro; se avisa a la persona mencionada.',
  collabReplyTopicLabel: 'Respuesta en una conversación',
  collabReplyTopicDescription: 'Alguien respondió en una conversación de comentarios de un registro; se avisa a quienes la iniciaron o respondieron en ella.',
  collabTopicTitleVariable: 'El título del aviso, en el idioma del destinatario, con el nombre de quien escribió el comentario',
  collabTopicBodyVariable: 'El comienzo del comentario',
  collabTopicActorNameVariable: 'El nombre de la persona que escribió el comentario',
  collabTopicUrlVariable: 'Solo avisos en la aplicación: el enlace que abre el registro en el comentario',
  collabTopicMentionUrlVariable: 'Solo correos: la dirección web completa que abre el registro en el comentario',
};

export const zhHantMessages: Messages = {
  activityCreated: '建立了 {{object}}「{{label}}」',
  activityUpdated: '更新了 {{object}}「{{label}}」',
  activityUpdatedFields: '更新了 {{object}}「{{label}}」：{{fields}}',
  activityMoreFields: '另外 {{count}} 個欄位',
  activityDeleted: '刪除了 {{object}}「{{label}}」',
  mentionedYou: '{{actor}} 提及了你',
  mentionedYouAnonymous: '有人提及了你',
  repliedToYourComment: '{{actor}} 回覆了你的留言',
  repliedInYourThread: '{{actor}} 回覆了你參與的留言',
  repliedAnonymous: '有人回覆了留言',
  activityValueTrue: '是',
  activityValueFalse: '否',
  collabMentionTopicLabel: '在留言中被提及',
  collabMentionTopicDescription: '有人在記錄的留言中用 @ 提及了某人；被提及的人會收到通知。',
  collabReplyTopicLabel: '留言回覆',
  collabReplyTopicDescription: '有人在記錄的留言中回覆；發起該留言或在其中回覆過的人會收到通知。',
  collabTopicTitleVariable: '通知標題，使用收件人的語言，寫明是誰發表的留言',
  collabTopicBodyVariable: '留言的開頭部分',
  collabTopicActorNameVariable: '發表該留言的人的姓名',
  collabTopicUrlVariable: '僅站內通知：開啟記錄並定位到該留言的連結',
  collabTopicMentionUrlVariable: '僅電子郵件：開啟記錄並定位到該留言的完整網址',
};

export const arMessages: Messages = {
  activityCreated: 'أنشأ {{object}} "{{label}}"',
  activityUpdated: 'حدّث {{object}} "{{label}}"',
  activityUpdatedFields: 'حدّث {{object}} "{{label}}": {{fields}}',
  activityMoreFields: '{{count}} أخرى',
  activityDeleted: 'حذف {{object}} "{{label}}"',
  mentionedYou: 'أشار إليك {{actor}}',
  mentionedYouAnonymous: 'تمت الإشارة إليك',
  repliedToYourComment: 'ردّ {{actor}} على تعليقك',
  repliedInYourThread: 'ردّ {{actor}} في محادثة تعليقات تشارك فيها',
  repliedAnonymous: 'ردّ أحدهم على تعليق',
  activityValueTrue: 'نعم',
  activityValueFalse: 'لا',
  collabMentionTopicLabel: 'إشارة في تعليق',
  collabMentionTopicDescription: 'أشار أحدهم إلى شخص باستخدام @ في تعليق على سجل؛ ويتم إبلاغ الشخص المشار إليه.',
  collabReplyTopicLabel: 'رد في محادثة تعليقات',
  collabReplyTopicDescription: 'ردّ أحدهم في محادثة تعليقات على سجل؛ ويتم إبلاغ من بدأها أو ردّ فيها.',
  collabTopicTitleVariable: 'عنوان الإشعار بلغة المستلم، ويتضمن اسم كاتب التعليق',
  collabTopicBodyVariable: 'بداية التعليق',
  collabTopicActorNameVariable: 'اسم كاتب التعليق',
  collabTopicUrlVariable: 'إشعارات التطبيق فقط: الرابط الذي يفتح السجل عند التعليق',
  collabTopicMentionUrlVariable: 'رسائل البريد الإلكتروني فقط: عنوان الويب الكامل الذي يفتح السجل عند التعليق',
};

export const frMessages: Messages = {
  activityCreated: 'A créé {{object}} « {{label}} »',
  activityUpdated: 'A modifié {{object}} « {{label}} »',
  activityUpdatedFields: 'A modifié {{object}} « {{label}} » : {{fields}}',
  activityMoreFields: '{{count}} de plus',
  activityDeleted: 'A supprimé {{object}} « {{label}} »',
  mentionedYou: '{{actor}} vous a mentionné',
  mentionedYouAnonymous: 'Vous avez été mentionné',
  repliedToYourComment: '{{actor}} a répondu à votre commentaire',
  repliedInYourThread: '{{actor}} a répondu dans une discussion à laquelle vous participez',
  repliedAnonymous: 'Quelqu\'un a répondu à un commentaire',
  activityValueTrue: 'Oui',
  activityValueFalse: 'Non',
  collabMentionTopicLabel: 'Mention dans un commentaire',
  collabMentionTopicDescription: 'Quelqu\'un a mentionné une personne avec @ dans un commentaire d\'un enregistrement ; la personne mentionnée est avertie.',
  collabReplyTopicLabel: 'Réponse dans une discussion',
  collabReplyTopicDescription: 'Quelqu\'un a répondu dans une discussion de commentaires d\'un enregistrement ; les personnes qui l\'ont lancée ou y ont répondu sont averties.',
  collabTopicTitleVariable: 'Le titre de l\'avis, dans la langue du destinataire, avec le nom de l\'auteur du commentaire',
  collabTopicBodyVariable: 'Le début du commentaire',
  collabTopicActorNameVariable: 'Le nom de l\'auteur du commentaire',
  collabTopicUrlVariable: 'Avis dans l\'application uniquement : le lien qui ouvre l\'enregistrement sur le commentaire',
  collabTopicMentionUrlVariable: 'E-mails uniquement : l\'adresse web complète qui ouvre l\'enregistrement sur le commentaire',
};

export const ptBRMessages: Messages = {
  activityCreated: 'Criou {{object}} "{{label}}"',
  activityUpdated: 'Atualizou {{object}} "{{label}}"',
  activityUpdatedFields: 'Atualizou {{object}} "{{label}}": {{fields}}',
  activityMoreFields: 'mais {{count}}',
  activityDeleted: 'Excluiu {{object}} "{{label}}"',
  mentionedYou: '{{actor}} mencionou você',
  mentionedYouAnonymous: 'Você foi mencionado',
  repliedToYourComment: '{{actor}} respondeu ao seu comentário',
  repliedInYourThread: '{{actor}} respondeu em uma conversa da qual você participa',
  repliedAnonymous: 'Alguém respondeu a um comentário',
  activityValueTrue: 'Sim',
  activityValueFalse: 'Não',
  collabMentionTopicLabel: 'Menção em um comentário',
  collabMentionTopicDescription: 'Alguém mencionou uma pessoa com @ em um comentário de um registro; a pessoa mencionada é avisada.',
  collabReplyTopicLabel: 'Resposta em uma conversa',
  collabReplyTopicDescription: 'Alguém respondeu em uma conversa de comentários de um registro; quem a iniciou ou respondeu nela é avisado.',
  collabTopicTitleVariable: 'O título do aviso, no idioma do destinatário, com o nome de quem escreveu o comentário',
  collabTopicBodyVariable: 'O início do comentário',
  collabTopicActorNameVariable: 'O nome de quem escreveu o comentário',
  collabTopicUrlVariable: 'Somente avisos no aplicativo: o link que abre o registro no comentário',
  collabTopicMentionUrlVariable: 'Somente e-mails: o endereço web completo que abre o registro no comentário',
};

export const ruMessages: Messages = {
  activityCreated: 'Создал(а) {{object}} «{{label}}»',
  activityUpdated: 'Изменил(а) {{object}} «{{label}}»',
  activityUpdatedFields: 'Изменил(а) {{object}} «{{label}}»: {{fields}}',
  activityMoreFields: 'ещё {{count}}',
  activityDeleted: 'Удалил(а) {{object}} «{{label}}»',
  mentionedYou: '{{actor}} упомянул(а) вас',
  mentionedYouAnonymous: 'Вас упомянули',
  repliedToYourComment: '{{actor}} ответил(а) на ваш комментарий',
  repliedInYourThread: '{{actor}} ответил(а) в обсуждении, в котором вы участвуете',
  repliedAnonymous: 'Кто-то ответил на комментарий',
  activityValueTrue: 'Да',
  activityValueFalse: 'Нет',
  collabMentionTopicLabel: 'Упоминание в комментарии',
  collabMentionTopicDescription: 'Кто-то упомянул человека через @ в комментарии к записи; упомянутый получает уведомление.',
  collabReplyTopicLabel: 'Ответ в обсуждении',
  collabReplyTopicDescription: 'Кто-то ответил в обсуждении комментариев к записи; уведомление получают те, кто начал обсуждение или отвечал в нём.',
  collabTopicTitleVariable: 'Заголовок уведомления на языке получателя, с именем автора комментария',
  collabTopicBodyVariable: 'Начало комментария',
  collabTopicActorNameVariable: 'Имя автора комментария',
  collabTopicUrlVariable: 'Только уведомления в приложении: ссылка, открывающая запись на этом комментарии',
  collabTopicMentionUrlVariable: 'Только письма: полный веб-адрес, открывающий запись на этом комментарии',
};

export const deMessages: Messages = {
  activityCreated: 'Hat {{object}} „{{label}}“ erstellt',
  activityUpdated: 'Hat {{object}} „{{label}}“ aktualisiert',
  activityUpdatedFields: 'Hat {{object}} „{{label}}“ aktualisiert: {{fields}}',
  activityMoreFields: '{{count}} weitere',
  activityDeleted: 'Hat {{object}} „{{label}}“ gelöscht',
  mentionedYou: '{{actor}} hat Sie erwähnt',
  mentionedYouAnonymous: 'Sie wurden erwähnt',
  repliedToYourComment: '{{actor}} hat auf Ihren Kommentar geantwortet',
  repliedInYourThread: '{{actor}} hat in einer Diskussion geantwortet, an der Sie beteiligt sind',
  repliedAnonymous: 'Jemand hat auf einen Kommentar geantwortet',
  activityValueTrue: 'Ja',
  activityValueFalse: 'Nein',
  collabMentionTopicLabel: 'Erwähnung in einem Kommentar',
  collabMentionTopicDescription: 'Jemand hat eine Person mit @ in einem Kommentar zu einem Datensatz erwähnt; die erwähnte Person wird benachrichtigt.',
  collabReplyTopicLabel: 'Antwort in einer Diskussion',
  collabReplyTopicDescription: 'Jemand hat in einer Kommentardiskussion zu einem Datensatz geantwortet; wer sie begonnen oder darin geantwortet hat, wird benachrichtigt.',
  collabTopicTitleVariable: 'Der Titel der Benachrichtigung in der Sprache des Empfängers, mit dem Namen der Person, die den Kommentar geschrieben hat',
  collabTopicBodyVariable: 'Der Anfang des Kommentars',
  collabTopicActorNameVariable: 'Der Name der Person, die den Kommentar geschrieben hat',
  collabTopicUrlVariable: 'Nur In-App-Benachrichtigungen: der Link, der den Datensatz beim Kommentar öffnet',
  collabTopicMentionUrlVariable: 'Nur E-Mails: die vollständige Webadresse, die den Datensatz beim Kommentar öffnet',
};

export const koMessages: Messages = {
  activityCreated: '{{object}} "{{label}}"을(를) 만들었습니다',
  activityUpdated: '{{object}} "{{label}}"을(를) 수정했습니다',
  activityUpdatedFields: '{{object}} "{{label}}"의 {{fields}}을(를) 수정했습니다',
  activityMoreFields: '외 {{count}}개',
  activityDeleted: '{{object}} "{{label}}"을(를) 삭제했습니다',
  mentionedYou: '{{actor}}님이 회원님을 멘션했습니다',
  mentionedYouAnonymous: '회원님이 멘션되었습니다',
  repliedToYourComment: '{{actor}}님이 회원님의 댓글에 답글을 남겼습니다',
  repliedInYourThread: '{{actor}}님이 회원님이 참여한 댓글에 답글을 남겼습니다',
  repliedAnonymous: '누군가 댓글에 답글을 남겼습니다',
  activityValueTrue: '예',
  activityValueFalse: '아니요',
  collabMentionTopicLabel: '댓글에서 멘션됨',
  collabMentionTopicDescription: '누군가 레코드의 댓글에서 @로 사람을 멘션하면 멘션된 사람에게 알림이 갑니다.',
  collabReplyTopicLabel: '댓글 답글',
  collabReplyTopicDescription: '누군가 레코드의 댓글에 답글을 남기면 그 댓글을 시작했거나 답글을 남긴 사람에게 알림이 갑니다.',
  collabTopicTitleVariable: '수신자의 언어로 된 알림 제목(댓글 작성자 이름 포함)',
  collabTopicBodyVariable: '댓글의 앞부분',
  collabTopicActorNameVariable: '댓글 작성자의 이름',
  collabTopicUrlVariable: '앱 내 알림 전용: 레코드를 열어 해당 댓글로 이동하는 링크',
  collabTopicMentionUrlVariable: '이메일 전용: 레코드를 열어 해당 댓글로 이동하는 전체 웹 주소',
};
