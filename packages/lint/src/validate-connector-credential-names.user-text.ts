// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences of `validate-connector-credential-names.ts`'s
 * findings (`connector-credential-platform-name` and
 * `flow-secret-platform-name`), in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`). The finding mechanism
 * and the locale ladder are `finding-user-text.ts`'s.
 *
 * Who reads it: the person who saved a connector or a flow in Studio, in their own
 * language. They meet it as a refusal when the name is new, and as an advisory
 * each time they save one that already held it.
 *
 * Params, set at the push site: `connector` or `flow`, and `name`, the reference
 * as written. ⛔ Nothing about whether a variable of that name is set.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { CONNECTOR_CREDENTIAL_PLATFORM_NAME, FLOW_SECRET_PLATFORM_NAME } from './validate-connector-credential-names.js';

export const CONNECTOR_CREDENTIAL_NAMES_USER_TEXT: UserTextCatalog = Object.freeze({
  [CONNECTOR_CREDENTIAL_PLATFORM_NAME]: {
    en: (p) =>
      `Connector "${p.connector}" names its credential "${p.name}", which is a setting of the platform, not a credential of the app. ` +
      `Give the credential a name of its own, such as BILLING_API_TOKEN, and set its value under that name.`,
    'zh-Hans': (p) =>
      `连接器“${p.connector}”的凭据名“${p.name}”是平台自己的设置，不是应用的凭据。` +
      `请另取一个名称，例如 BILLING_API_TOKEN，并在该名称下设置它的值。`,
    'zh-Hant': (p) =>
      `聯結器「${p.connector}」的憑據名稱「${p.name}」是平台自己的設定，不是應用程式的憑據。` +
      `請另取一個名稱，例如 BILLING_API_TOKEN，並在該名稱下設定它的值。`,
    es: (p) =>
      `El conector "${p.connector}" llama a su credencial "${p.name}", que es un ajuste de la plataforma y no una credencial de la aplicación. ` +
      `Dé a la credencial un nombre propio, por ejemplo BILLING_API_TOKEN, y establezca su valor con ese nombre.`,
    ar: (p) =>
      `يسمّي الموصل "${p.connector}" بيانات اعتماده "${p.name}"، وهذا إعداد خاص بالمنصة وليس بيانات اعتماد للتطبيق. ` +
      `اختر لبيانات الاعتماد اسمًا خاصًا بها، مثل BILLING_API_TOKEN، وعيّن قيمتها تحت ذلك الاسم.`,
    fr: (p) =>
      `Le connecteur « ${p.connector} » nomme son identifiant « ${p.name} », qui est un paramètre de la plateforme et non un identifiant de l’application. ` +
      `Donnez-lui un nom qui lui est propre, par exemple BILLING_API_TOKEN, et définissez sa valeur sous ce nom.`,
    'pt-BR': (p) =>
      `O conector "${p.connector}" chama a credencial de "${p.name}", que é uma configuração da plataforma e não uma credencial do aplicativo. ` +
      `Dê à credencial um nome próprio, por exemplo BILLING_API_TOKEN, e defina o valor dela com esse nome.`,
    ru: (p) =>
      `Коннектор «${p.connector}» называет свои учётные данные «${p.name}», а это настройка платформы, а не учётные данные приложения. ` +
      `Дайте им собственное имя, например BILLING_API_TOKEN, и задайте значение под этим именем.`,
    de: (p) =>
      `Der Connector „${p.connector}“ nennt seine Zugangsdaten „${p.name}“. Das ist der Name einer Einstellung der Plattform, nicht der von Zugangsdaten der App. ` +
      `Geben Sie den Zugangsdaten einen eigenen Namen, zum Beispiel BILLING_API_TOKEN, und legen Sie den Wert unter diesem Namen fest.`,
    ja: (p) =>
      `コネクタ「${p.connector}」の認証情報名「${p.name}」はプラットフォームの設定の名前で、アプリの認証情報ではありません。` +
      `認証情報に独自の名前（例: BILLING_API_TOKEN）を付け、その名前で値を設定してください。`,
    ko: (p) =>
      `커넥터 "${p.connector}"의 자격 증명 이름 "${p.name}"은(는) 플랫폼 설정의 이름이며 앱의 자격 증명이 아닙니다. ` +
      `자격 증명에 고유한 이름(예: BILLING_API_TOKEN)을 지정하고 그 이름으로 값을 설정하세요.`,
  },
  [FLOW_SECRET_PLATFORM_NAME]: {
    en: (p) =>
      `Flow "${p.flow}" names its secret "${p.name}", which is a setting of the platform, not a secret of the app. ` +
      `Give the secret a name of its own, such as SRM_HEARTBEAT_SECRET, and set its value under that name.`,
    'zh-Hans': (p) =>
      `流程“${p.flow}”的密钥名“${p.name}”是平台自己的设置，不是应用的密钥。` +
      `请另取一个名称，例如 SRM_HEARTBEAT_SECRET，并在该名称下设置它的值。`,
    'zh-Hant': (p) =>
      `流程「${p.flow}」的金鑰名稱「${p.name}」是平台自己的設定，不是應用程式的金鑰。` +
      `請另取一個名稱，例如 SRM_HEARTBEAT_SECRET，並在該名稱下設定它的值。`,
    es: (p) =>
      `El flujo "${p.flow}" llama a su secreto "${p.name}", que es un ajuste de la plataforma y no un secreto de la aplicación. ` +
      `Dé al secreto un nombre propio, por ejemplo SRM_HEARTBEAT_SECRET, y establezca su valor con ese nombre.`,
    ar: (p) =>
      `يسمّي التدفق "${p.flow}" سرّه "${p.name}"، وهذا إعداد خاص بالمنصة وليس سرًا للتطبيق. ` +
      `اختر للسر اسمًا خاصًا به، مثل SRM_HEARTBEAT_SECRET، وعيّن قيمته تحت ذلك الاسم.`,
    fr: (p) =>
      `Le flux « ${p.flow} » nomme son secret « ${p.name} », qui est un paramètre de la plateforme et non un secret de l’application. ` +
      `Donnez-lui un nom qui lui est propre, par exemple SRM_HEARTBEAT_SECRET, et définissez sa valeur sous ce nom.`,
    'pt-BR': (p) =>
      `O fluxo "${p.flow}" chama o segredo de "${p.name}", que é uma configuração da plataforma e não um segredo do aplicativo. ` +
      `Dê ao segredo um nome próprio, por exemplo SRM_HEARTBEAT_SECRET, e defina o valor dele com esse nome.`,
    ru: (p) =>
      `Поток «${p.flow}» называет свой секрет «${p.name}», а это настройка платформы, а не секрет приложения. ` +
      `Дайте секрету собственное имя, например SRM_HEARTBEAT_SECRET, и задайте значение под этим именем.`,
    de: (p) =>
      `Der Flow „${p.flow}“ nennt sein Geheimnis „${p.name}“. Das ist der Name einer Einstellung der Plattform, nicht der eines Geheimnisses der App. ` +
      `Geben Sie dem Geheimnis einen eigenen Namen, zum Beispiel SRM_HEARTBEAT_SECRET, und legen Sie den Wert unter diesem Namen fest.`,
    ja: (p) =>
      `フロー「${p.flow}」のシークレット名「${p.name}」はプラットフォームの設定の名前で、アプリのシークレットではありません。` +
      `シークレットに独自の名前（例: SRM_HEARTBEAT_SECRET）を付け、その名前で値を設定してください。`,
    ko: (p) =>
      `플로우 "${p.flow}"의 비밀 이름 "${p.name}"은(는) 플랫폼 설정의 이름이며 앱의 비밀이 아닙니다. ` +
      `비밀에 고유한 이름(예: SRM_HEARTBEAT_SECRET)을 지정하고 그 이름으로 값을 설정하세요.`,
  },
});
