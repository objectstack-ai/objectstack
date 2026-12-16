// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The texts of the notice a person receives when an administrator removes
 * one of their linked sign-in methods (`../admin-unlink-account.ts`, topic
 * `auth.identity_unlinked`), and of that topic as the messaging service's
 * topic registry describes it to an administrator picking a topic for a
 * template row (`../identity-unlink-notice.ts`).
 *
 * The `messages` group of this package's bundle (`./index.ts`), beside the
 * auth SMS topics, under the same rules (`./phone-sms-topics.ts`): single-
 * segment ids that start with `auth`, the English record the one source and
 * every descriptor's or notice's fallback, every locale carrying exactly the
 * English ids, re-translated in the same change as its English entry.
 * `{{providerName}}` is the provider's display name, the one its sign-in
 * button shows (`../provider-display-name.ts`).
 */

import type { TranslationData } from '@objectstack/spec/system';

type Messages = NonNullable<TranslationData['messages']>;

export const enIdentityUnlinkNoticeMessages = {
  authIdentityUnlinkedTopicLabel: 'Sign-in method removed by an administrator',
  authIdentityUnlinkedTopicDescription:
    'An administrator removed one of a person\'s linked sign-in methods; the person is told which one.',
  authIdentityUnlinkedProviderNameVariable: 'The name of the sign-in method that was removed.',
  authIdentityUnlinkedTitle: 'A sign-in method was removed from your account',
  authIdentityUnlinkedBody:
    'An administrator removed {{providerName}} from the ways you sign in, so you can no longer sign in with it. '
    + 'You can link it again yourself on the Linked Accounts page of your account. If you did not expect this, contact your administrator.',
} as const satisfies Messages;

/** One text id of the notice's catalog. */
export type IdentityUnlinkNoticeMessageId = keyof typeof enIdentityUnlinkNoticeMessages;

/** A translated locale's record: every English id, and no other. */
type LocaleMessages = Record<IdentityUnlinkNoticeMessageId, string>;

export const zhCNIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: '管理员移除了登录方式',
  authIdentityUnlinkedTopicDescription: '管理员移除了某人已关联的一种登录方式；系统会告诉对方是哪一种。',
  authIdentityUnlinkedProviderNameVariable: '被移除的登录方式的名称。',
  authIdentityUnlinkedTitle: '你的账号被移除了一种登录方式',
  authIdentityUnlinkedBody:
    '管理员已从你的登录方式中移除了 {{providerName}}，你将无法再用它登录。你可以在账号的“已关联账户”页面自行重新关联它。如果这不在你的预期之内，请联系管理员。',
};

export const zhHantIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: '管理員移除了登入方式',
  authIdentityUnlinkedTopicDescription: '管理員移除了某人已連結的一種登入方式；系統會告訴對方是哪一種。',
  authIdentityUnlinkedProviderNameVariable: '被移除的登入方式的名稱。',
  authIdentityUnlinkedTitle: '你的帳號被移除了一種登入方式',
  authIdentityUnlinkedBody:
    '管理員已從你的登入方式中移除了 {{providerName}}，你將無法再用它登入。你可以在帳號的「已關聯賬戶」頁面自行重新關聯它。如果這不在你的預期之內，請聯絡管理員。',
};

export const jaJPIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: '管理者によるサインイン方法の削除',
  authIdentityUnlinkedTopicDescription:
    '管理者がユーザーのリンク済みサインイン方法の 1 つを削除したとき、どの方法かを本人に知らせます。',
  authIdentityUnlinkedProviderNameVariable: '削除されたサインイン方法の名前。',
  authIdentityUnlinkedTitle: 'アカウントからサインイン方法が削除されました',
  authIdentityUnlinkedBody:
    '管理者があなたのサインイン方法から {{providerName}} を削除したため、今後はこの方法でサインインできません。'
    + 'アカウントの「連携済みアカウント」ページから、ご自身で再び連携できます。心当たりがない場合は、管理者に連絡してください。',
};

export const koIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: '관리자가 로그인 방법을 제거함',
  authIdentityUnlinkedTopicDescription:
    '관리자가 사용자의 연결된 로그인 방법 중 하나를 제거했을 때, 어떤 방법인지 본인에게 알립니다.',
  authIdentityUnlinkedProviderNameVariable: '제거된 로그인 방법의 이름.',
  authIdentityUnlinkedTitle: '계정에서 로그인 방법이 제거되었습니다',
  authIdentityUnlinkedBody:
    '관리자가 로그인 방법에서 {{providerName}}을(를) 제거하여 더 이상 이 방법으로 로그인할 수 없습니다. '
    + '계정의 ‘연결된 계정’ 페이지에서 직접 다시 연결할 수 있습니다. 예상하지 못한 변경이라면 관리자에게 문의하세요.',
};

export const esESIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: 'Método de inicio de sesión quitado por un administrador',
  authIdentityUnlinkedTopicDescription:
    'Un administrador quitó uno de los métodos de inicio de sesión vinculados de una persona; se le indica cuál.',
  authIdentityUnlinkedProviderNameVariable: 'El nombre del método de inicio de sesión que se quitó.',
  authIdentityUnlinkedTitle: 'Se quitó un método de inicio de sesión de tu cuenta',
  authIdentityUnlinkedBody:
    'Un administrador quitó {{providerName}} de tus métodos de inicio de sesión, así que ya no puedes iniciar sesión con él. '
    + 'Puedes volver a vincularlo tú mismo desde la página Cuentas vinculadas de tu cuenta. Si no lo esperabas, ponte en contacto con tu administrador.',
};

export const frIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: 'Méthode de connexion retirée par un administrateur',
  authIdentityUnlinkedTopicDescription:
    'Un administrateur a retiré l’une des méthodes de connexion associées d’une personne ; elle est informée de laquelle.',
  authIdentityUnlinkedProviderNameVariable: 'Le nom de la méthode de connexion retirée.',
  authIdentityUnlinkedTitle: 'Une méthode de connexion a été retirée de votre compte',
  authIdentityUnlinkedBody:
    'Un administrateur a retiré {{providerName}} de vos méthodes de connexion : vous ne pouvez plus vous connecter avec. '
    + 'Vous pouvez le lier à nouveau vous-même depuis la page Comptes liés de votre compte. Si vous ne vous y attendiez pas, contactez votre administrateur.',
};

export const ptBRIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: 'Método de login removido por um administrador',
  authIdentityUnlinkedTopicDescription:
    'Um administrador removeu um dos métodos de login vinculados de uma pessoa; ela é informada de qual.',
  authIdentityUnlinkedProviderNameVariable: 'O nome do método de login removido.',
  authIdentityUnlinkedTitle: 'Um método de login foi removido da sua conta',
  authIdentityUnlinkedBody:
    'Um administrador removeu {{providerName}} dos seus métodos de login, então você não pode mais entrar com ele. '
    + 'Você mesmo pode vinculá-lo novamente na página Contas vinculadas da sua conta. Se você não esperava por isso, fale com o seu administrador.',
};

export const deIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: 'Anmeldemethode von einem Administrator entfernt',
  authIdentityUnlinkedTopicDescription:
    'Ein Administrator hat eine der verknüpften Anmeldemethoden einer Person entfernt; die Person erfährt, welche.',
  authIdentityUnlinkedProviderNameVariable: 'Der Name der entfernten Anmeldemethode.',
  authIdentityUnlinkedTitle: 'Eine Anmeldemethode wurde aus Ihrem Konto entfernt',
  authIdentityUnlinkedBody:
    'Ein Administrator hat {{providerName}} aus Ihren Anmeldemethoden entfernt, Sie können sich damit nicht mehr anmelden. '
    + 'Sie können es auf der Seite „Verknüpfte Konten“ Ihres Kontos selbst wieder verknüpfen. Wenn Sie das nicht erwartet haben, wenden Sie sich an Ihren Administrator.',
};

export const ruIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: 'Администратор удалил способ входа',
  authIdentityUnlinkedTopicDescription:
    'Администратор удалил один из привязанных способов входа пользователя; пользователю сообщается, какой именно.',
  authIdentityUnlinkedProviderNameVariable: 'Название удалённого способа входа.',
  authIdentityUnlinkedTitle: 'Из вашей учётной записи удалён способ входа',
  authIdentityUnlinkedBody:
    'Администратор удалил {{providerName}} из ваших способов входа, поэтому войти с его помощью больше нельзя. '
    + 'Вы можете снова привязать его сами на странице «Связанные аккаунты» вашей учётной записи. Если вы этого не ожидали, обратитесь к администратору.',
};

export const arIdentityUnlinkNoticeMessages: LocaleMessages = {
  authIdentityUnlinkedTopicLabel: 'إزالة طريقة تسجيل دخول بواسطة مسؤول',
  authIdentityUnlinkedTopicDescription:
    'أزال مسؤول إحدى طرق تسجيل الدخول المرتبطة بشخص ما؛ ويتم إبلاغ الشخص بالطريقة التي أُزيلت.',
  authIdentityUnlinkedProviderNameVariable: 'اسم طريقة تسجيل الدخول التي أُزيلت.',
  authIdentityUnlinkedTitle: 'تمت إزالة طريقة تسجيل دخول من حسابك',
  authIdentityUnlinkedBody:
    'أزال مسؤول {{providerName}} من طرق تسجيل الدخول الخاصة بك، لذا لم يعد بإمكانك تسجيل الدخول بها. '
    + 'يمكنك ربطه مرة أخرى بنفسك من صفحة «الحسابات المرتبطة» في حسابك. إذا لم تكن تتوقع ذلك، فتواصل مع المسؤول.',
};
