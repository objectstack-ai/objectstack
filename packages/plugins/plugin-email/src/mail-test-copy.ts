// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { resolveLocale } from '@objectstack/core';
import type { MailDeliveryCopyLocale } from './live-transport-status.js';
import { EMAIL_TRANSPORT_PROVIDERS, unsupportedProviderFix } from './transports/index.js';

/**
 * The refusals "Send test email" (`mail/test`, `email-plugin.ts`) answers
 * before anything is sent: no recipient, an SMTP form with no host, a provider
 * nothing can deliver with, a missing API key, a transport that cannot be
 * built. They are toasts the administrator reads on Setup → Email, so they are
 * written in the caller's display language, as the answers after a send
 * already are (`MAIL_DELIVERY_COPY` in `live-transport-status.ts`).
 *
 * Keyed by that table's language set ({@link MailDeliveryCopyLocale}), so the
 * two tables cannot cover different languages: a language one of them gains
 * fails this file's type-check until it gains an entry here too. A language
 * with no entry is answered in English.
 *
 * Beside them, the test mail's own subject and text (#40302), in the same
 * language and named with the sender's brand rather than "ObjectStack".
 *
 * The English entry keeps the words these refusals have always had, and its
 * provider fix is `unsupportedProviderFix` itself, the sentence the capability
 * argument and the transport factory share.
 */
export interface MailTestCopy {
  /** The request names no `to` and no one is signed in. */
  noRecipient: string;
  /** The signed-in admin's own address could not be read (`error` is the read's own words). */
  recipientUnreadable(error: string): string;
  /** The signed-in admin's account holds no address. */
  recipientNoAddress: string;
  /** The form's provider is `smtp` and it names no host. */
  smtpHostRequired: string;
  /** No provider was chosen, on the form or saved, so the manifest default would answer {@link MailTestCopy.smtpHostRequired} (#40302). */
  providerRequired: string;
  /** The form's transport could not be built (`name` is `SMTP` or the provider tag). */
  transportBuildFailed(name: string, error: string): string;
  /** The form's provider is one no transport is built for; `fix` is {@link MailTestCopy.providerFix}'s sentence. */
  providerNotDeliverable(provider: string, fix: string): string;
  /** What to do about `provider`: the retired-provider route for `sendgrid` / `ses`, else pick one of `providers`. */
  providerFix(provider: string, providers: string): string;
  /** An API provider with no API key on the form. */
  apiKeyRequired(provider: string): string;
  /** The test mail's subject; `brand` is the name the mail goes out under (the From name). */
  testMailSubject(brand: string): string;
  /** The test mail's text; `brand` as in {@link MailTestCopy.testMailSubject}. */
  testMailText(brand: string): string;
}

/** The two retired provider tags, each with its SMTP route (`RETIRED_EMAIL_PROVIDERS`). */
type RetiredGuidance = Record<'sendgrid' | 'ses', string>;

function fixWith(retired: RetiredGuidance, pickOne: (providers: string) => string) {
  return (provider: string, providers: string): string =>
    Object.prototype.hasOwnProperty.call(retired, provider)
      ? retired[provider as keyof RetiredGuidance]
      : pickOne(providers);
}

export const MAIL_TEST_COPY: Record<MailDeliveryCopyLocale, MailTestCopy> = {
  en: {
    noRecipient: 'No recipient — nothing was sent. The test email goes to the signed-in admin\'s own email '
      + 'address, and no one is signed in on this call. Sign in as an admin whose account has an email '
      + 'address, then press Send test email again.',
    recipientUnreadable: (error) => `Could not read your account's email address to send the test to (${error}) `
      + '— nothing was sent. The test email goes to the signed-in admin\'s own address; '
      + 'press Send test email again once your account can be read.',
    recipientNoAddress: 'Your account has no email address, and the test is sent to the signed-in admin\'s own address '
      + '— nothing was sent. Press Send test email while signed in as an admin whose account has an email '
      + 'address.',
    smtpHostRequired: 'SMTP host is required — nothing was sent.',
    providerRequired: 'No provider is chosen — nothing was sent. Pick a provider under Provider, fill in its settings, then press Send test email again.',
    transportBuildFailed: (name, error) => `Failed to build ${name} transport: ${error}`,
    providerNotDeliverable: (provider, fix) => `provider='${provider}' is not a provider this server can deliver with, so NOTHING was `
      + `sent (and nothing has been sent through it since it was saved). Fix: ${fix}`,
    providerFix: (provider) => unsupportedProviderFix(provider),
    apiKeyRequired: (provider) => `${provider}: api_key is required.`,
    testMailSubject: (brand) => `${brand} mail test`,
    testMailText: (brand) => `This is a test email from ${brand}. If you are reading it, ${brand} can deliver mail.`,
  },
  'zh-CN': {
    noRecipient: '没有收件人，未发送任何邮件。测试邮件发往当前登录管理员自己的邮箱，而这次请求没有登录用户。'
      + '请以账号带有邮箱地址的管理员身份登录，再点「发送测试邮件」。',
    recipientUnreadable: (error) => `无法读取你账号的邮箱地址来发送测试邮件（${error}），未发送任何邮件。`
      + '测试邮件发往当前登录管理员自己的邮箱；账号可以读取后，请再点「发送测试邮件」。',
    recipientNoAddress: '你的账号没有邮箱地址，而测试邮件发往当前登录管理员自己的邮箱，因此未发送任何邮件。'
      + '请以账号带有邮箱地址的管理员身份登录后，再点「发送测试邮件」。',
    smtpHostRequired: '需要填写 SMTP 主机，未发送任何邮件。',
    providerRequired: '尚未选择服务商，未发送任何邮件。请先在「服务商」中选择一个服务商并填好其设置，再点「发送测试邮件」。',
    transportBuildFailed: (name, error) => `无法建立 ${name} 投递方式：${error}`,
    providerNotDeliverable: (provider, fix) => `服务商「${provider}」不是本服务器能够投递的服务商，因此未发送任何邮件`
      + `（自保存以来也没有任何邮件经它发出）。解决办法：${fix}`,
    providerFix: fixWith(
      {
        sendgrid: '平台从未提供 SendGrid HTTP API 投递方式。请改用服务商 smtp：主机 smtp.sendgrid.net，端口 587，'
          + '用户名 apikey，密码填你的 SendGrid API 密钥。',
        ses: '平台从未提供 Amazon SES HTTP API 投递方式。请改用服务商 smtp：主机 email-smtp.<region>.amazonaws.com，'
          + '端口 587，并使用 SES SMTP 凭据（在 SES 控制台生成，不是你的 AWS 访问密钥）。',
      },
      (providers) => `在「服务商」中选择 ${providers} 之一并保存。`,
    ),
    apiKeyRequired: (provider) => `${provider} 需要填写 API 密钥（api_key），未发送任何邮件。`,
    testMailSubject: (brand) => `${brand} 测试邮件`,
    testMailText: (brand) => `这是来自 ${brand} 的测试邮件。能读到这封邮件，说明 ${brand} 已经可以发送邮件。`,
  },
  'zh-Hant': {
    noRecipient: '沒有收件人，未寄出任何郵件。測試郵件寄往目前登入管理員自己的信箱，而這次請求沒有登入的使用者。'
      + '請以帳號帶有電子郵件地址的管理員身分登入，再按「傳送測試郵件」。',
    recipientUnreadable: (error) => `無法讀取你帳號的電子郵件地址來寄送測試郵件（${error}），未寄出任何郵件。`
      + '測試郵件寄往目前登入管理員自己的信箱；帳號可以讀取後，請再按「傳送測試郵件」。',
    recipientNoAddress: '你的帳號沒有電子郵件地址，而測試郵件寄往目前登入管理員自己的信箱，因此未寄出任何郵件。'
      + '請以帳號帶有電子郵件地址的管理員身分登入後，再按「傳送測試郵件」。',
    smtpHostRequired: '需要填寫 SMTP 主機，未寄出任何郵件。',
    providerRequired: '尚未選擇服務商，未寄出任何郵件。請先在「服務商」中選擇一個服務商並填好其設定，再按「傳送測試郵件」。',
    transportBuildFailed: (name, error) => `無法建立 ${name} 傳送方式：${error}`,
    providerNotDeliverable: (provider, fix) => `服務商「${provider}」不是本伺服器能夠傳送的服務商，因此未寄出任何郵件`
      + `（自儲存以來也沒有任何郵件經它寄出）。解決方法：${fix}`,
    providerFix: fixWith(
      {
        sendgrid: '平台從未提供 SendGrid HTTP API 傳送方式。請改用服務商 smtp：主機 smtp.sendgrid.net，連接埠 587，'
          + '使用者名稱 apikey，密碼填你的 SendGrid API 金鑰。',
        ses: '平台從未提供 Amazon SES HTTP API 傳送方式。請改用服務商 smtp：主機 email-smtp.<region>.amazonaws.com，'
          + '連接埠 587，並使用 SES SMTP 憑證（在 SES 主控台產生，不是你的 AWS 存取金鑰）。',
      },
      (providers) => `在「服務商」中選擇 ${providers} 之一並儲存。`,
    ),
    apiKeyRequired: (provider) => `${provider} 需要填寫 API 金鑰（api_key），未寄出任何郵件。`,
    testMailSubject: (brand) => `${brand} 測試郵件`,
    testMailText: (brand) => `這是來自 ${brand} 的測試郵件。能讀到這封郵件，表示 ${brand} 已經可以寄送郵件。`,
  },
  'ja-JP': {
    noRecipient: '宛先がないため、何も送信されていません。テストメールはサインイン中の管理者自身のアドレスに送られますが、'
      + 'この呼び出しにはサインイン中のユーザーがいません。メールアドレスのあるアカウントの管理者としてサインインし、'
      + 'もう一度「テストメール送信」を押してください。',
    recipientUnreadable: (error) => `テストの送信先となるアカウントのメールアドレスを読み取れませんでした（${error}）。`
      + '何も送信されていません。テストメールはサインイン中の管理者自身のアドレスに送られます。'
      + 'アカウントを読み取れるようになったら、もう一度「テストメール送信」を押してください。',
    recipientNoAddress: 'アカウントにメールアドレスがなく、テストメールはサインイン中の管理者自身のアドレスに送られるため、'
      + '何も送信されていません。メールアドレスのあるアカウントの管理者としてサインインして「テストメール送信」を押してください。',
    smtpHostRequired: 'SMTP ホストが必要です。何も送信されていません。',
    providerRequired: 'プロバイダーが選択されていないため、何も送信されていません。「プロバイダー」でプロバイダーを選び、その設定を入力してから、もう一度「テストメール送信」を押してください。',
    transportBuildFailed: (name, error) => `${name} の配信方法を構築できませんでした: ${error}`,
    providerNotDeliverable: (provider, fix) => `プロバイダー「${provider}」はこのサーバーが配信に使えるプロバイダーではないため、`
      + `何も送信されていません（保存されて以来、これを通じて送信されたメールもありません）。対処: ${fix}`,
    providerFix: fixWith(
      {
        sendgrid: 'SendGrid の HTTP API 配信方法は実装されたことがありません。プロバイダー smtp を使い、ホスト '
          + 'smtp.sendgrid.net、ポート 587、ユーザー名 apikey、パスワードに SendGrid の API キーを指定してください。',
        ses: 'Amazon SES の HTTP API 配信方法は実装されたことがありません。プロバイダー smtp を使い、ホスト '
          + 'email-smtp.<region>.amazonaws.com、ポート 587、SES の SMTP 認証情報（SES コンソールで生成するもので、'
          + 'AWS のアクセスキーではありません）を指定してください。',
      },
      (providers) => `「プロバイダー」で ${providers} のいずれかを選んで保存してください。`,
    ),
    apiKeyRequired: (provider) => `${provider} には API キー（api_key）が必要です。何も送信されていません。`,
    testMailSubject: (brand) => `${brand} テストメール`,
    testMailText: (brand) => `これは ${brand} のテストメールです。このメールが届いていれば、${brand} はメールを送信できます。`,
  },
  'es-ES': {
    noRecipient: 'No hay destinatario: no se ha enviado nada. El correo de prueba va a la dirección del propio '
      + 'administrador que ha iniciado sesión, y en esta llamada no hay nadie con la sesión iniciada. Inicie sesión '
      + 'como un administrador cuya cuenta tenga dirección de correo y vuelva a pulsar «Enviar correo de prueba».',
    recipientUnreadable: (error) => `No se pudo leer la dirección de correo de su cuenta para enviarle la prueba (${error}): `
      + 'no se ha enviado nada. El correo de prueba va a la dirección del propio administrador que ha iniciado sesión; '
      + 'vuelva a pulsar «Enviar correo de prueba» cuando su cuenta se pueda leer.',
    recipientNoAddress: 'Su cuenta no tiene dirección de correo, y la prueba se envía a la dirección del propio '
      + 'administrador que ha iniciado sesión: no se ha enviado nada. Pulse «Enviar correo de prueba» con la sesión '
      + 'iniciada como un administrador cuya cuenta tenga dirección de correo.',
    smtpHostRequired: 'Hace falta el host SMTP: no se ha enviado nada.',
    providerRequired: 'No se ha elegido ningún proveedor; no se ha enviado nada. Elija un proveedor en Proveedor, complete su configuración y vuelva a pulsar Enviar correo de prueba.',
    transportBuildFailed: (name, error) => `No se pudo crear el transporte ${name}: ${error}`,
    providerNotDeliverable: (provider, fix) => `El proveedor «${provider}» no es uno con el que este servidor pueda entregar, `
      + `así que NO se ha enviado nada (ni se ha enviado nada a través de él desde que se guardó). Solución: ${fix}`,
    providerFix: fixWith(
      {
        sendgrid: 'nunca se implementó un transporte por la API HTTP de SendGrid. Use el proveedor smtp con el host '
          + 'smtp.sendgrid.net, el puerto 587, el usuario apikey y su clave de API de SendGrid como contraseña.',
        ses: 'nunca se implementó un transporte por la API HTTP de Amazon SES. Use el proveedor smtp con el host '
          + 'email-smtp.<region>.amazonaws.com, el puerto 587 y las credenciales SMTP de SES (generadas en la consola '
          + 'de SES; NO son sus claves de acceso de AWS).',
      },
      (providers) => `elija uno de ${providers} en «Proveedor» y guarde.`,
    ),
    apiKeyRequired: (provider) => `${provider}: hace falta la clave de API (api_key); no se ha enviado nada.`,
    testMailSubject: (brand) => `Correo de prueba de ${brand}`,
    testMailText: (brand) => `Este es un correo de prueba de ${brand}. Si lo está leyendo, ${brand} puede enviar correo.`,
  },
  ar: {
    noRecipient: 'لا يوجد مستلم، فلم يُرسَل أي شيء. يُرسَل البريد التجريبي إلى عنوان المسؤول المسجِّل دخوله نفسه، ولا يوجد '
      + 'مستخدم مسجِّل دخوله في هذا الطلب. سجِّل الدخول بحساب مسؤول له عنوان بريد إلكتروني، ثم اضغط زر البريد التجريبي مرة أخرى.',
    recipientUnreadable: (error) => `تعذّرت قراءة عنوان البريد الإلكتروني لحسابك لإرسال البريد التجريبي إليه (${error})، `
      + 'فلم يُرسَل أي شيء. يُرسَل البريد التجريبي إلى عنوان المسؤول المسجِّل دخوله نفسه؛ اضغط زر البريد التجريبي مرة أخرى '
      + 'عندما تصبح قراءة حسابك ممكنة.',
    recipientNoAddress: 'لا يحمل حسابك عنوان بريد إلكتروني، والبريد التجريبي يُرسَل إلى عنوان المسؤول المسجِّل دخوله نفسه، '
      + 'فلم يُرسَل أي شيء. اضغط زر البريد التجريبي وأنت مسجِّل الدخول بحساب مسؤول له عنوان بريد إلكتروني.',
    smtpHostRequired: 'مضيف SMTP مطلوب، فلم يُرسَل أي شيء.',
    providerRequired: 'لم يتم اختيار مزوّد، فلم يُرسَل أي شيء. اختر مزوّدًا في حقل «المزوّد» واملأ إعداداته، ثم اضغط «إرسال بريد تجريبي» مرة أخرى.',
    transportBuildFailed: (name, error) => `تعذّر إنشاء وسيلة النقل ${name}: ${error}`,
    providerNotDeliverable: (provider, fix) => `الموفّر «${provider}» ليس موفّرًا يستطيع هذا الخادم التسليم عبره، فلم يُرسَل `
      + `أي شيء (ولم يُرسَل عبره أي بريد منذ حفظه). الحل: ${fix}`,
    providerFix: fixWith(
      {
        sendgrid: 'لم تُنفَّذ قط وسيلة نقل عبر واجهة HTTP الخاصة بـ SendGrid. استخدم الموفّر smtp مع المضيف smtp.sendgrid.net '
          + 'والمنفذ 587 واسم المستخدم apikey ومفتاح API الخاص بـ SendGrid كلمةً للمرور.',
        ses: 'لم تُنفَّذ قط وسيلة نقل عبر واجهة HTTP الخاصة بـ Amazon SES. استخدم الموفّر smtp مع المضيف '
          + 'email-smtp.<region>.amazonaws.com والمنفذ 587 وبيانات اعتماد SMTP الخاصة بـ SES (تُنشأ في وحدة تحكم SES، '
          + 'وليست مفاتيح الوصول إلى AWS).',
      },
      (providers) => `اختر أحد ${providers} في «الموفّر» واحفظ.`,
    ),
    apiKeyRequired: (provider) => `${provider}: مفتاح API ‏(api_key) مطلوب، فلم يُرسَل أي شيء.`,
    testMailSubject: (brand) => `رسالة اختبار من ${brand}`,
    testMailText: (brand) => `هذه رسالة بريد إلكتروني تجريبية من ${brand}. إذا كنت تقرؤها، فإن ${brand} قادر على إرسال البريد.`,
  },
  fr: {
    noRecipient: 'Aucun destinataire : rien n’a été envoyé. L’e-mail de test part vers l’adresse de l’administrateur '
      + 'connecté lui-même, et personne n’est connecté pour cet appel. Connectez-vous en tant qu’administrateur dont le '
      + 'compte a une adresse e-mail, puis appuyez de nouveau sur « Envoyer un e-mail de test ».',
    recipientUnreadable: (error) => `Impossible de lire l’adresse e-mail de votre compte pour y envoyer le test (${error}) : `
      + 'rien n’a été envoyé. L’e-mail de test part vers l’adresse de l’administrateur connecté lui-même ; appuyez de '
      + 'nouveau sur « Envoyer un e-mail de test » quand votre compte pourra être lu.',
    recipientNoAddress: 'Votre compte n’a pas d’adresse e-mail, et le test part vers l’adresse de l’administrateur '
      + 'connecté lui-même : rien n’a été envoyé. Appuyez sur « Envoyer un e-mail de test » en étant connecté en tant '
      + 'qu’administrateur dont le compte a une adresse e-mail.',
    smtpHostRequired: 'L’hôte SMTP est obligatoire : rien n’a été envoyé.',
    providerRequired: 'Aucun fournisseur n’est choisi ; rien n’a été envoyé. Choisissez un fournisseur dans « Fournisseur », renseignez ses paramètres, puis appuyez de nouveau sur « Envoyer un e-mail de test ».',
    transportBuildFailed: (name, error) => `Impossible de créer le transport ${name} : ${error}`,
    providerNotDeliverable: (provider, fix) => `Le fournisseur « ${provider} » n’est pas un fournisseur par lequel ce serveur `
      + `peut livrer, donc RIEN n’a été envoyé (et rien n’est passé par lui depuis qu’il a été enregistré). Correction : ${fix}`,
    providerFix: fixWith(
      {
        sendgrid: 'aucun transport par l’API HTTP de SendGrid n’a jamais été implémenté. Utilisez le fournisseur smtp '
          + 'avec l’hôte smtp.sendgrid.net, le port 587, l’utilisateur apikey et votre clé d’API SendGrid comme mot de passe.',
        ses: 'aucun transport par l’API HTTP d’Amazon SES n’a jamais été implémenté. Utilisez le fournisseur smtp avec '
          + 'l’hôte email-smtp.<region>.amazonaws.com, le port 587 et les identifiants SMTP de SES (générés dans la '
          + 'console SES ; ce ne sont PAS vos clés d’accès AWS).',
      },
      (providers) => `choisissez l’un de ${providers} dans « Fournisseur » et enregistrez.`,
    ),
    apiKeyRequired: (provider) => `${provider} : la clé d’API (api_key) est obligatoire ; rien n’a été envoyé.`,
    testMailSubject: (brand) => `E-mail de test de ${brand}`,
    testMailText: (brand) => `Ceci est un e-mail de test de ${brand}. Si vous le lisez, ${brand} peut envoyer des e-mails.`,
  },
  'pt-BR': {
    noRecipient: 'Sem destinatário: nada foi enviado. O e-mail de teste vai para o endereço do próprio administrador '
      + 'conectado, e ninguém está conectado nesta chamada. Entre como um administrador cuja conta tenha endereço de '
      + 'e-mail e pressione "Enviar e-mail de teste" novamente.',
    recipientUnreadable: (error) => `Não foi possível ler o endereço de e-mail da sua conta para enviar o teste (${error}): `
      + 'nada foi enviado. O e-mail de teste vai para o endereço do próprio administrador conectado; pressione '
      + '"Enviar e-mail de teste" novamente quando sua conta puder ser lida.',
    recipientNoAddress: 'Sua conta não tem endereço de e-mail, e o teste é enviado para o endereço do próprio '
      + 'administrador conectado: nada foi enviado. Pressione "Enviar e-mail de teste" conectado como um administrador '
      + 'cuja conta tenha endereço de e-mail.',
    smtpHostRequired: 'O host SMTP é obrigatório: nada foi enviado.',
    providerRequired: 'Nenhum provedor foi escolhido; nada foi enviado. Escolha um provedor em Provedor, preencha as configurações dele e pressione Enviar e-mail de teste novamente.',
    transportBuildFailed: (name, error) => `Não foi possível criar o transporte ${name}: ${error}`,
    providerNotDeliverable: (provider, fix) => `O provedor "${provider}" não é um provedor pelo qual este servidor consiga `
      + `entregar, então NADA foi enviado (e nada passou por ele desde que foi salvo). Correção: ${fix}`,
    providerFix: fixWith(
      {
        sendgrid: 'nunca foi implementado um transporte pela API HTTP do SendGrid. Use o provedor smtp com o host '
          + 'smtp.sendgrid.net, a porta 587, o usuário apikey e sua chave de API do SendGrid como senha.',
        ses: 'nunca foi implementado um transporte pela API HTTP do Amazon SES. Use o provedor smtp com o host '
          + 'email-smtp.<region>.amazonaws.com, a porta 587 e as credenciais SMTP do SES (geradas no console do SES; '
          + 'NÃO são suas chaves de acesso da AWS).',
      },
      (providers) => `escolha um de ${providers} em "Provedor" e salve.`,
    ),
    apiKeyRequired: (provider) => `${provider}: a chave de API (api_key) é obrigatória; nada foi enviado.`,
    testMailSubject: (brand) => `E-mail de teste do ${brand}`,
    testMailText: (brand) => `Este é um e-mail de teste do ${brand}. Se você está lendo esta mensagem, o ${brand} consegue enviar e-mails.`,
  },
  ru: {
    noRecipient: 'Нет получателя — ничего не отправлено. Тестовое письмо отправляется на адрес самого вошедшего '
      + 'администратора, а в этом запросе никто не вошёл в систему. Войдите как администратор, у учётной записи '
      + 'которого есть адрес электронной почты, и снова нажмите «Отправить тестовое письмо».',
    recipientUnreadable: (error) => `Не удалось прочитать адрес электронной почты вашей учётной записи для отправки теста (${error}) `
      + '— ничего не отправлено. Тестовое письмо отправляется на адрес самого вошедшего администратора; снова нажмите '
      + '«Отправить тестовое письмо», когда вашу учётную запись можно будет прочитать.',
    recipientNoAddress: 'У вашей учётной записи нет адреса электронной почты, а тест отправляется на адрес самого '
      + 'вошедшего администратора — ничего не отправлено. Нажмите «Отправить тестовое письмо», войдя как администратор, '
      + 'у учётной записи которого есть адрес электронной почты.',
    smtpHostRequired: 'Требуется SMTP-хост — ничего не отправлено.',
    providerRequired: 'Провайдер не выбран — ничего не отправлено. Выберите провайдера в поле «Провайдер», заполните его настройки и снова нажмите «Отправить тестовое письмо».',
    transportBuildFailed: (name, error) => `Не удалось создать транспорт ${name}: ${error}`,
    providerNotDeliverable: (provider, fix) => `Провайдер «${provider}» — не тот, через который этот сервер может доставлять `
      + `почту, поэтому НИЧЕГО не отправлено (и через него ничего не отправлялось с момента сохранения). Решение: ${fix}`,
    providerFix: fixWith(
      {
        sendgrid: 'транспорт через HTTP API SendGrid никогда не был реализован. Используйте провайдер smtp с хостом '
          + 'smtp.sendgrid.net, портом 587, именем пользователя apikey и вашим API-ключом SendGrid в качестве пароля.',
        ses: 'транспорт через HTTP API Amazon SES никогда не был реализован. Используйте провайдер smtp с хостом '
          + 'email-smtp.<region>.amazonaws.com, портом 587 и SMTP-учётными данными SES (создаются в консоли SES; '
          + 'это НЕ ваши ключи доступа AWS).',
      },
      (providers) => `выберите один из вариантов ${providers} в поле «Провайдер» и сохраните.`,
    ),
    apiKeyRequired: (provider) => `${provider}: требуется API-ключ (api_key) — ничего не отправлено.`,
    testMailSubject: (brand) => `Тестовое письмо ${brand}`,
    testMailText: (brand) => `Это тестовое письмо от ${brand}. Если вы его читаете, ${brand} может отправлять почту.`,
  },
  de: {
    noRecipient: 'Kein Empfänger – es wurde nichts gesendet. Die Test-E-Mail geht an die eigene Adresse des '
      + 'angemeldeten Administrators, und bei diesem Aufruf ist niemand angemeldet. Melden Sie sich als Administrator '
      + 'an, dessen Konto eine E-Mail-Adresse hat, und drücken Sie erneut „Test-E-Mail senden“.',
    recipientUnreadable: (error) => `Die E-Mail-Adresse Ihres Kontos konnte für den Test nicht gelesen werden (${error}) `
      + '– es wurde nichts gesendet. Die Test-E-Mail geht an die eigene Adresse des angemeldeten Administrators; '
      + 'drücken Sie erneut „Test-E-Mail senden“, sobald Ihr Konto gelesen werden kann.',
    recipientNoAddress: 'Ihr Konto hat keine E-Mail-Adresse, und der Test geht an die eigene Adresse des angemeldeten '
      + 'Administrators – es wurde nichts gesendet. Drücken Sie „Test-E-Mail senden“, während Sie als Administrator '
      + 'angemeldet sind, dessen Konto eine E-Mail-Adresse hat.',
    smtpHostRequired: 'Der SMTP-Host ist erforderlich – es wurde nichts gesendet.',
    providerRequired: 'Es ist kein Anbieter ausgewählt – es wurde nichts gesendet. Wählen Sie unter Anbieter einen Anbieter, füllen Sie seine Einstellungen aus und klicken Sie dann erneut auf Test-E-Mail senden.',
    transportBuildFailed: (name, error) => `Der Transport ${name} konnte nicht erstellt werden: ${error}`,
    providerNotDeliverable: (provider, fix) => `Der Anbieter „${provider}“ ist keiner, über den dieser Server zustellen kann, `
      + `daher wurde NICHTS gesendet (und seit dem Speichern wurde nichts über ihn gesendet). Lösung: ${fix}`,
    providerFix: fixWith(
      {
        sendgrid: 'ein Transport über die HTTP-API von SendGrid wurde nie implementiert. Verwenden Sie den Anbieter smtp '
          + 'mit dem Host smtp.sendgrid.net, Port 587, dem Benutzernamen apikey und Ihrem SendGrid-API-Schlüssel als Passwort.',
        ses: 'ein Transport über die HTTP-API von Amazon SES wurde nie implementiert. Verwenden Sie den Anbieter smtp mit '
          + 'dem Host email-smtp.<region>.amazonaws.com, Port 587 und SES-SMTP-Zugangsdaten (in der SES-Konsole erzeugt; '
          + 'das sind NICHT Ihre AWS-Zugriffsschlüssel).',
      },
      (providers) => `wählen Sie unter „Anbieter“ einen von ${providers} und speichern Sie.`,
    ),
    apiKeyRequired: (provider) => `${provider}: Der API-Schlüssel (api_key) ist erforderlich – es wurde nichts gesendet.`,
    testMailSubject: (brand) => `Testmail von ${brand}`,
    testMailText: (brand) => `Dies ist eine Testmail von ${brand}. Wenn Sie sie lesen, kann ${brand} E-Mails zustellen.`,
  },
  ko: {
    noRecipient: '받는 사람이 없어 아무것도 보내지 않았습니다. 테스트 메일은 로그인한 관리자 본인의 주소로 가는데, 이 요청에는 '
      + '로그인한 사용자가 없습니다. 이메일 주소가 있는 계정의 관리자로 로그인한 뒤 테스트 메일 보내기를 다시 누르세요.',
    recipientUnreadable: (error) => `테스트를 보낼 계정의 이메일 주소를 읽지 못했습니다(${error}). 아무것도 보내지 않았습니다. `
      + '테스트 메일은 로그인한 관리자 본인의 주소로 갑니다. 계정을 읽을 수 있게 되면 테스트 메일 보내기를 다시 누르세요.',
    recipientNoAddress: '계정에 이메일 주소가 없고 테스트는 로그인한 관리자 본인의 주소로 보내지므로 아무것도 보내지 '
      + '않았습니다. 이메일 주소가 있는 계정의 관리자로 로그인한 상태에서 테스트 메일 보내기를 누르세요.',
    smtpHostRequired: 'SMTP 호스트가 필요합니다. 아무것도 보내지 않았습니다.',
    providerRequired: '공급자를 선택하지 않아 아무것도 보내지 않았습니다. [공급자]에서 공급자를 선택하고 설정을 입력한 뒤 [테스트 이메일 보내기]를 다시 누르세요.',
    transportBuildFailed: (name, error) => `${name} 전송 방식을 만들지 못했습니다: ${error}`,
    providerNotDeliverable: (provider, fix) => `공급자 「${provider}」은(는) 이 서버가 전달에 사용할 수 있는 공급자가 아니므로 `
      + `아무것도 보내지 않았습니다(저장된 이후 이를 통해 보낸 메일도 없습니다). 해결 방법: ${fix}`,
    providerFix: fixWith(
      {
        sendgrid: 'SendGrid HTTP API 전송 방식은 구현된 적이 없습니다. 공급자 smtp를 사용하고 호스트 smtp.sendgrid.net, '
          + '포트 587, 사용자 이름 apikey, 비밀번호에 SendGrid API 키를 입력하세요.',
        ses: 'Amazon SES HTTP API 전송 방식은 구현된 적이 없습니다. 공급자 smtp를 사용하고 호스트 '
          + 'email-smtp.<region>.amazonaws.com, 포트 587, SES SMTP 자격 증명(SES 콘솔에서 생성하며 AWS 액세스 키가 '
          + '아닙니다)을 입력하세요.',
      },
      (providers) => `「공급자」에서 ${providers} 중 하나를 선택하고 저장하세요.`,
    ),
    apiKeyRequired: (provider) => `${provider}에는 API 키(api_key)가 필요합니다. 아무것도 보내지 않았습니다.`,
    testMailSubject: (brand) => `${brand} 테스트 메일`,
    testMailText: (brand) => `${brand}에서 보낸 테스트 메일입니다. 이 메일을 읽고 있다면 ${brand}에서 메일을 보낼 수 있습니다.`,
  },
};

const COPY_LOCALES = Object.keys(MAIL_TEST_COPY);

/** The refusals for a caller's display language: exact, then by language, else English. */
export function mailTestCopy(locale: string | undefined): MailTestCopy {
  const picked = locale ? resolveLocale(locale, COPY_LOCALES) : undefined;
  return MAIL_TEST_COPY[(picked ?? 'en') as keyof typeof MAIL_TEST_COPY];
}

/** The fix sentence for a provider nothing can deliver with, in `copy`'s language. */
export function mailTestProviderFix(copy: MailTestCopy, provider: string): string {
  return copy.providerFix(provider, EMAIL_TRANSPORT_PROVIDERS.join(' / '));
}
