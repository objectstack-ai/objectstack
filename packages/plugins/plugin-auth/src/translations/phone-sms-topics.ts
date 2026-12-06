// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The texts of the two auth SMS topics, as the messaging service's topic
 * registry renders them to an administrator picking a topic
 * (`../phone-sms-notification-topics.ts`): each topic's name and when it fires,
 * and what each payload member a template may use holds.
 *
 * They are the `messages` group of this package's translation bundle (ADR-0029
 * D8, `./index.ts`), so a descriptor names each text by its catalog key
 * (`messages.<id>`) and the registry asks the `i18n` service for it in the
 * reader's language. Ids are single-segment on purpose: `t()` resolves a key by
 * walking its dot path into nested objects, so a flat id holding a dot would
 * never resolve. Every id starts with `auth` because the `messages` group is
 * shared by every bundle loaded into one `i18n` service.
 *
 * HAND-AUTHORED. The English record is the one source: each descriptor's
 * fallback IS its entry here, so the catalog and the fallback cannot drift.
 * When an English text changes, re-translate its entry in every locale in the
 * same change: nothing marks a translation stale.
 * `phone-sms-notification-topics.test.ts` pins that every locale carries
 * exactly the English ids, and the rendering in each language.
 */

import type { TranslationData } from '@objectstack/spec/system';

type Messages = NonNullable<TranslationData['messages']>;

export const enPhoneSmsTopicMessages = {
  authPhoneOtpTopicLabel: 'Phone verification code',
  authPhoneOtpTopicDescription:
    'A person asked to sign in or reset their password with their phone number; the text message carries a one-time code.',
  authPhoneInviteTopicLabel: 'Phone account invitation',
  authPhoneInviteTopicDescription:
    'An administrator imported a person with a phone number and chose to invite them; the text message tells them how to sign in.',
  authPhoneSmsAppNameVariable: 'The name of the app the person signs in to.',
  authPhoneOtpCodeVariable: 'The one-time code the person enters to sign in or reset their password.',
  authPhoneOtpMinutesVariable: 'How many minutes the code stays valid.',
  authPhoneInviteLoginUrlVariable: 'The address of the sign-in page.',
  authPhoneInviteBaseUrlVariable: 'The address of the server alone, without the sign-in page.',
} as const satisfies Messages;

/** One text id of the catalog. */
export type PhoneSmsTopicMessageId = keyof typeof enPhoneSmsTopicMessages;

/** A translated locale's record: every English id, and no other. */
type LocaleMessages = Record<PhoneSmsTopicMessageId, string>;

export const zhCNPhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: '手机验证码',
  authPhoneOtpTopicDescription: '有人请求使用手机号登录或重置密码；短信中包含一次性验证码。',
  authPhoneInviteTopicLabel: '手机账号邀请',
  authPhoneInviteTopicDescription: '管理员导入了一位带手机号的人员并选择邀请其加入；短信告诉对方如何登录。',
  authPhoneSmsAppNameVariable: '对方登录的应用名称。',
  authPhoneOtpCodeVariable: '对方登录或重置密码时输入的一次性验证码。',
  authPhoneOtpMinutesVariable: '验证码的有效分钟数。',
  authPhoneInviteLoginUrlVariable: '登录页面的地址。',
  authPhoneInviteBaseUrlVariable: '服务器本身的地址，不含登录页面。',
};

export const zhHantPhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: '手機驗證碼',
  authPhoneOtpTopicDescription: '有人要求使用手機號碼登入或重設密碼；簡訊中包含一次性驗證碼。',
  authPhoneInviteTopicLabel: '手機帳號邀請',
  authPhoneInviteTopicDescription: '管理員匯入了一位帶有手機號碼的人員並選擇邀請對方；簡訊告訴對方如何登入。',
  authPhoneSmsAppNameVariable: '對方登入的應用程式名稱。',
  authPhoneOtpCodeVariable: '對方登入或重設密碼時輸入的一次性驗證碼。',
  authPhoneOtpMinutesVariable: '驗證碼的有效分鐘數。',
  authPhoneInviteLoginUrlVariable: '登入頁面的網址。',
  authPhoneInviteBaseUrlVariable: '伺服器本身的網址，不含登入頁面。',
};

export const jaJPPhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: '電話番号の確認コード',
  authPhoneOtpTopicDescription:
    'ユーザーが電話番号でのサインインまたはパスワードのリセットを求めたとき、ワンタイムコードを記載した SMS が送られます。',
  authPhoneInviteTopicLabel: '電話番号によるアカウント招待',
  authPhoneInviteTopicDescription:
    '管理者が電話番号を持つユーザーをインポートして招待を選んだとき、サインイン方法を伝える SMS が送られます。',
  authPhoneSmsAppNameVariable: 'ユーザーがサインインするアプリの名前。',
  authPhoneOtpCodeVariable: 'ユーザーがサインインやパスワードのリセットで入力するワンタイムコード。',
  authPhoneOtpMinutesVariable: 'コードの有効期間（分）。',
  authPhoneInviteLoginUrlVariable: 'サインインページのアドレス。',
  authPhoneInviteBaseUrlVariable: 'サインインページを含まない、サーバーだけのアドレス。',
};

export const koPhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: '휴대폰 인증 코드',
  authPhoneOtpTopicDescription:
    '사용자가 휴대폰 번호로 로그인하거나 비밀번호를 재설정하도록 요청했습니다. 문자 메시지에 일회용 코드가 들어 있습니다.',
  authPhoneInviteTopicLabel: '휴대폰 계정 초대',
  authPhoneInviteTopicDescription:
    '관리자가 휴대폰 번호가 있는 사용자를 가져오고 초대를 선택했습니다. 문자 메시지로 로그인 방법을 안내합니다.',
  authPhoneSmsAppNameVariable: '사용자가 로그인하는 앱의 이름.',
  authPhoneOtpCodeVariable: '사용자가 로그인하거나 비밀번호를 재설정할 때 입력하는 일회용 코드.',
  authPhoneOtpMinutesVariable: '코드가 유효한 시간(분).',
  authPhoneInviteLoginUrlVariable: '로그인 페이지의 주소.',
  authPhoneInviteBaseUrlVariable: '로그인 페이지를 제외한 서버 자체의 주소.',
};

export const esESPhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: 'Código de verificación por teléfono',
  authPhoneOtpTopicDescription:
    'Una persona pidió iniciar sesión o restablecer su contraseña con su número de teléfono; el mensaje de texto lleva un código de un solo uso.',
  authPhoneInviteTopicLabel: 'Invitación a una cuenta por teléfono',
  authPhoneInviteTopicDescription:
    'Un administrador importó a una persona con un número de teléfono y eligió invitarla; el mensaje de texto le indica cómo iniciar sesión.',
  authPhoneSmsAppNameVariable: 'El nombre de la aplicación en la que la persona inicia sesión.',
  authPhoneOtpCodeVariable: 'El código de un solo uso que la persona introduce para iniciar sesión o restablecer su contraseña.',
  authPhoneOtpMinutesVariable: 'Cuántos minutos sigue siendo válido el código.',
  authPhoneInviteLoginUrlVariable: 'La dirección de la página de inicio de sesión.',
  authPhoneInviteBaseUrlVariable: 'La dirección del servidor solo, sin la página de inicio de sesión.',
};

export const frPhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: 'Code de vérification par téléphone',
  authPhoneOtpTopicDescription:
    'Une personne a demandé à se connecter ou à réinitialiser son mot de passe avec son numéro de téléphone ; le SMS contient un code à usage unique.',
  authPhoneInviteTopicLabel: 'Invitation à un compte par téléphone',
  authPhoneInviteTopicDescription:
    'Un administrateur a importé une personne avec un numéro de téléphone et a choisi de l’inviter ; le SMS lui indique comment se connecter.',
  authPhoneSmsAppNameVariable: 'Le nom de l’application à laquelle la personne se connecte.',
  authPhoneOtpCodeVariable: 'Le code à usage unique que la personne saisit pour se connecter ou réinitialiser son mot de passe.',
  authPhoneOtpMinutesVariable: 'Pendant combien de minutes le code reste valable.',
  authPhoneInviteLoginUrlVariable: 'L’adresse de la page de connexion.',
  authPhoneInviteBaseUrlVariable: 'L’adresse du serveur seule, sans la page de connexion.',
};

export const ptBRPhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: 'Código de verificação por telefone',
  authPhoneOtpTopicDescription:
    'Uma pessoa pediu para entrar ou redefinir a senha com o número de telefone; a mensagem de texto traz um código de uso único.',
  authPhoneInviteTopicLabel: 'Convite para conta por telefone',
  authPhoneInviteTopicDescription:
    'Um administrador importou uma pessoa com número de telefone e optou por convidá-la; a mensagem de texto explica como entrar.',
  authPhoneSmsAppNameVariable: 'O nome do aplicativo em que a pessoa entra.',
  authPhoneOtpCodeVariable: 'O código de uso único que a pessoa digita para entrar ou redefinir a senha.',
  authPhoneOtpMinutesVariable: 'Por quantos minutos o código continua válido.',
  authPhoneInviteLoginUrlVariable: 'O endereço da página de entrada.',
  authPhoneInviteBaseUrlVariable: 'O endereço do servidor sozinho, sem a página de entrada.',
};

export const dePhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: 'Bestätigungscode per Telefon',
  authPhoneOtpTopicDescription:
    'Eine Person hat angefordert, sich mit ihrer Telefonnummer anzumelden oder ihr Passwort zurückzusetzen; die SMS enthält einen Einmalcode.',
  authPhoneInviteTopicLabel: 'Kontoeinladung per Telefon',
  authPhoneInviteTopicDescription:
    'Ein Administrator hat eine Person mit Telefonnummer importiert und sie eingeladen; die SMS erklärt ihr, wie sie sich anmeldet.',
  authPhoneSmsAppNameVariable: 'Der Name der App, bei der sich die Person anmeldet.',
  authPhoneOtpCodeVariable: 'Der Einmalcode, den die Person zum Anmelden oder Zurücksetzen ihres Passworts eingibt.',
  authPhoneOtpMinutesVariable: 'Wie viele Minuten der Code gültig bleibt.',
  authPhoneInviteLoginUrlVariable: 'Die Adresse der Anmeldeseite.',
  authPhoneInviteBaseUrlVariable: 'Die Adresse des Servers allein, ohne die Anmeldeseite.',
};

export const ruPhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: 'Код подтверждения по телефону',
  authPhoneOtpTopicDescription:
    'Пользователь запросил вход или сброс пароля по номеру телефона; в SMS содержится одноразовый код.',
  authPhoneInviteTopicLabel: 'Приглашение в учётную запись по телефону',
  authPhoneInviteTopicDescription:
    'Администратор импортировал пользователя с номером телефона и решил пригласить его; SMS сообщает, как войти.',
  authPhoneSmsAppNameVariable: 'Название приложения, в которое входит пользователь.',
  authPhoneOtpCodeVariable: 'Одноразовый код, который пользователь вводит для входа или сброса пароля.',
  authPhoneOtpMinutesVariable: 'Сколько минут код остаётся действительным.',
  authPhoneInviteLoginUrlVariable: 'Адрес страницы входа.',
  authPhoneInviteBaseUrlVariable: 'Адрес самого сервера, без страницы входа.',
};

export const arPhoneSmsTopicMessages: LocaleMessages = {
  authPhoneOtpTopicLabel: 'رمز التحقق عبر الهاتف',
  authPhoneOtpTopicDescription:
    'طلب شخص تسجيل الدخول أو إعادة تعيين كلمة المرور برقم هاتفه؛ تحمل الرسالة النصية رمزًا لمرة واحدة.',
  authPhoneInviteTopicLabel: 'دعوة إلى حساب عبر الهاتف',
  authPhoneInviteTopicDescription:
    'استورد مسؤول شخصًا برقم هاتف واختار دعوته؛ تخبره الرسالة النصية بكيفية تسجيل الدخول.',
  authPhoneSmsAppNameVariable: 'اسم التطبيق الذي يسجّل الشخص الدخول إليه.',
  authPhoneOtpCodeVariable: 'الرمز لمرة واحدة الذي يُدخله الشخص لتسجيل الدخول أو إعادة تعيين كلمة المرور.',
  authPhoneOtpMinutesVariable: 'عدد الدقائق التي يبقى فيها الرمز صالحًا.',
  authPhoneInviteLoginUrlVariable: 'عنوان صفحة تسجيل الدخول.',
  authPhoneInviteBaseUrlVariable: 'عنوان الخادم وحده، من دون صفحة تسجيل الدخول.',
};
