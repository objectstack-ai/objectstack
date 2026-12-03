// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { resolveLocale } from '@objectstack/core';
import type { SettingsCopyLocale } from './settings-copy-locale.js';

/**
 * What Setup → Authentication states about email and password sign-in as it
 * RUNS, when that differs from the switch on the page.
 *
 * The switch shows what `auth.email_password_enabled` resolves to. With nothing
 * stored that is the deployment's own declaration (`emailAndPassword.enabled`,
 * `auth-settings-declared-defaults.ts`), which is what runs, so the switch
 * itself says it and nothing is stated. What the value still cannot say is a
 * stored value the runtime does not apply: on a cloud-managed runtime that
 * holds email and password off (`emailPasswordHeldOffByHost`), a value stored
 * on shows the switch on for a sign-in method that is off; and any other
 * disagreement between the switch and what runs. Likewise for
 * self-registration: a `signup_enabled` stored on, where the deployment forces
 * sign-up off (SSO-only, cloud-managed, `OS_DISABLE_SIGNUP`), shows the switch
 * on for a sign-up the runtime does not offer
 * ({@link describeSignUpLiveStatus}). Those head the page as a `warning`.
 *
 * The auth rate-limit pair is the one group no value states while nothing is
 * saved for it: the fields read the manifest's 10 / 60, while the auth
 * instance runs the auth library's own per-path rules, or the deployment's
 * declared `rateLimit`, neither of them the per-endpoint cap the pair writes.
 * So with nothing saved the page says which runs, as an `info` after any
 * `warning` ({@link describeRateLimitLiveStatus}); a saved value retires it.
 *
 * The settings service's live-status seam (`registerLiveStatus`) is how a page
 * says what runs beside what is stored; its `values` serve option-bearing keys
 * only, so a toggle is stated in the banner that heads the page. Read at
 * request time, never recorded at boot.
 *
 * Same shape as service-settings' `SettingsLiveStatus`, restated because this
 * plugin reaches the settings service through a structural surface and takes
 * no package dependency on it.
 */
export interface AuthLiveStatus {
  label: string;
  bannerText: string;
  bannerSeverity: 'info' | 'warning';
}

/** What the statement is judged from, all read on the page request. */
export interface EmailPasswordLiveInput {
  /** Whether email and password sign-in runs: `getPublicConfig().emailPassword.enabled`. */
  running: boolean;
  /** `auth.email_password_enabled` as the page reads it (`SettingsService.get`). */
  shown: { value?: unknown; source?: string } | undefined;
  /** A cloud-managed runtime whose deployment declared it off (`emailPasswordHeldOffByHost`). */
  heldOffByHost: boolean;
  /** The caller's display language; a language with no entry is answered in English. */
  locale?: string;
}

/** The words of the statement, one entry per language on the platform locale table. */
export interface AuthLiveStatusCopy {
  /** Held off by the host on a cloud-managed runtime, over a value stored on. */
  managedOffLabel: string;
  managedOffText: string;
  /** Any other disagreement between the switch and what runs. */
  differsLabel(running: boolean): string;
  differsText: string;
  /** Self-registration forced off by the deployment, over `signup_enabled` stored on. */
  signupForcedOffLabel: string;
  signupForcedOffText: string;
  /** Nothing saved for the rate-limit pair: the pair the fields show is not applied. */
  rateLimitLabel: string;
  /** What runs instead ({@link RateLimitRuns}), after the pair the fields show. */
  rateLimitText(shown: RateLimitShown, runs: RateLimitRuns): string;
}

/** The rate-limit pair as the page shows it, ready to print. */
export interface RateLimitShown {
  max: string;
  window: string;
}

/**
 * What the auth instance runs while nothing is saved for the rate-limit pair:
 * the auth library's own per-path rules (the deployment declares no limit of
 * its own), a declared `rateLimit` turned off, or the declared pair as the
 * library reads it, on in production only unless declared on.
 */
export type RateLimitRuns =
  | { kind: 'library' }
  | { kind: 'declared-off' }
  | { kind: 'declared'; max: number; window: number; productionOnly: boolean };

/** The sentences of the rate-limit statement in one language, composed by {@link rateLimitText}. */
interface RateLimitSentences {
  notApplied(shown: RateLimitShown): string;
  library: string;
  declaredOff: string;
  declared(runs: Extract<RateLimitRuns, { kind: 'declared' }>): string;
  save: string;
}

/** One language's statement: the shown pair is not applied, what runs instead, what a save does. */
function rateLimitText(sentences: RateLimitSentences): AuthLiveStatusCopy['rateLimitText'] {
  return (shown, runs) => sentences.notApplied(shown)
    + (runs.kind === 'library' ? sentences.library : runs.kind === 'declared-off' ? sentences.declaredOff : sentences.declared(runs))
    + sentences.save;
}

export const AUTH_LIVE_STATUS_COPY: Record<SettingsCopyLocale, AuthLiveStatusCopy> = {
  en: {
    managedOffLabel: 'Email and password sign-in is off on this environment',
    managedOffText: 'This environment is cloud-managed and its deployment turns email and password sign-in off: '
      + 'people sign in through the identity provider of the organisation that hosts it, and the sign-in page '
      + 'offers no email and password form. The switch below does not change that, and a value saved on is not '
      + 'applied.',
    differsLabel: (running) => `Email and password sign-in is ${running ? 'on' : 'off'} in the running system`,
    differsText: 'The switch below shows the saved setting, which is not what runs right now.',
    signupForcedOffLabel: 'Self-registration is off on this environment',
    signupForcedOffText: 'This environment\'s deployment turns self-registration off (single sign-on only, a cloud-managed '
      + 'environment, or the server configuration): people join only by invitation or through the identity '
      + 'provider, and the sign-in page offers no sign-up. The switch below does not change that, and a '
      + 'value saved on is not applied.',
    rateLimitLabel: 'The auth rate limit shown below is not applied',
    rateLimitText: rateLimitText({
      notApplied: (shown) => 'Nothing is saved for the two rate-limit fields under Anti-abuse, so the cap they show '
        + `(${shown.max} requests per ${shown.window} seconds) is not applied.`,
      library: ' The auth library\'s own per-path limits run instead, and only in production.',
      declaredOff: ' The server configuration turns rate limiting off.',
      declared: (runs) => ` The server configuration's limit runs instead: ${runs.max} requests per ${runs.window} seconds `
        + `for each address${runs.productionOnly ? ', only in production' : ''}, on every path without a rule of its own `
        + '(the auth library keeps its own rules for sign-in, sign-up and password reset).',
      save: ' Saving a value applies it to sign-in, sign-up, password reset, invitation acceptance and the phone-code '
        + 'endpoints.',
    }),
  },
  'zh-CN': {
    managedOffLabel: '本环境已关闭邮箱/密码登录',
    managedOffText: '本环境由云端托管，其部署关闭了邮箱/密码登录：用户通过托管本环境的组织的身份提供方登录，'
      + '登录页不提供邮箱/密码表单。下方开关无法改变这一点，保存为开的值不会生效。',
    differsLabel: (running) => `实际运行中邮箱/密码登录为${running ? '开' : '关'}`,
    differsText: '下方开关显示的是已保存的设置，并非当前实际运行的状态。',
    signupForcedOffLabel: '本环境已关闭自助注册',
    signupForcedOffText: '本环境的部署关闭了自助注册（仅单点登录、云端托管环境或服务器配置）：用户只能通过邀请或身份提供方加入，登录页不提供注册入口。下方开关无法改变这一点，保存为开的值不会生效。',
    rateLimitLabel: '下方显示的认证限流未生效',
    rateLimitText: rateLimitText({
      notApplied: (shown) => `“防滥用”下的两个限流字段尚未保存任何值，因此其显示的上限（每 ${shown.window} 秒 ${shown.max} 次请求）并未生效。`,
      library: '实际运行的是认证库自带的按路径限流，且仅在生产环境中启用。',
      declaredOff: '服务器配置关闭了限流。',
      declared: (runs) => `实际运行的是服务器配置中的限流：每个地址每 ${runs.window} 秒 ${runs.max} 次请求`
        + `${runs.productionOnly ? '（仅在生产环境中）' : ''}，适用于没有单独规则的路径（认证库对登录、注册和密码重置保留其自带规则）。`,
      save: '保存一个值后，它将应用于登录、注册、密码重置、接受邀请和手机验证码接口。',
    }),
  },
  'zh-Hant': {
    managedOffLabel: '本環境已關閉電子郵件／密碼登入',
    managedOffText: '本環境由雲端代管，其部署關閉了電子郵件／密碼登入：使用者透過代管本環境之組織的身分識別提供者登入，'
      + '登入頁不提供電子郵件／密碼表單。下方開關無法改變這一點，儲存為開的值不會生效。',
    differsLabel: (running) => `實際執行中電子郵件／密碼登入為${running ? '開' : '關'}`,
    differsText: '下方開關顯示的是已儲存的設定，並非目前實際執行的狀態。',
    signupForcedOffLabel: '本環境已關閉自助註冊',
    signupForcedOffText: '本環境的部署關閉了自助註冊（僅單一登入、雲端代管環境或伺服器設定）：使用者只能透過邀請或身分識別提供者加入，登入頁不提供註冊入口。下方開關無法改變這一點，儲存為開的值不會生效。',
    rateLimitLabel: '下方顯示的驗證限流未生效',
    rateLimitText: rateLimitText({
      notApplied: (shown) => `「防濫用」下的兩個限流欄位尚未儲存任何值，因此其顯示的上限（每 ${shown.window} 秒 ${shown.max} 次請求）並未生效。`,
      library: '實際執行的是驗證程式庫內建的依路徑限流，且僅在正式環境中啟用。',
      declaredOff: '伺服器設定關閉了限流。',
      declared: (runs) => `實際執行的是伺服器設定中的限流：每個位址每 ${runs.window} 秒 ${runs.max} 次請求`
        + `${runs.productionOnly ? '（僅在正式環境中）' : ''}，適用於沒有個別規則的路徑（驗證程式庫對登入、註冊和重設密碼保留其內建規則）。`,
      save: '儲存一個值後，它將套用於登入、註冊、重設密碼、接受邀請和手機驗證碼端點。',
    }),
  },
  'ja-JP': {
    managedOffLabel: 'この環境ではメール/パスワードによるサインインはオフです',
    managedOffText: 'この環境はクラウドで管理されており、そのデプロイでメール/パスワードによるサインインがオフになっています。'
      + 'ユーザーはこの環境をホストする組織の ID プロバイダーでサインインし、サインインページにメール/パスワードのフォームは'
      + '表示されません。下のスイッチではこれを変更できず、オンで保存された値は適用されません。',
    differsLabel: (running) => `実行中のシステムではメール/パスワードによるサインインは${running ? 'オン' : 'オフ'}です`,
    differsText: '下のスイッチは保存済みの設定を表示しており、現在の実際の動作とは異なります。',
    signupForcedOffLabel: 'この環境ではセルフ登録はオフです',
    signupForcedOffText: 'この環境のデプロイでセルフ登録がオフになっています（シングルサインオンのみ、クラウド管理環境、または'
      + 'サーバー構成）。ユーザーは招待または ID プロバイダー経由でのみ参加でき、サインインページに登録の'
      + '入口は表示されません。下のスイッチではこれを変更できず、オンで保存された値は適用されません。',
    rateLimitLabel: '下に表示された認証のレート制限は適用されていません',
    rateLimitText: rateLimitText({
      notApplied: (shown) => '「不正利用対策」の 2 つのレート制限フィールドには値が保存されていないため、表示されている上限'
        + `（${shown.window} 秒あたり ${shown.max} リクエスト）は適用されていません。`,
      library: '代わりに認証ライブラリ独自のパスごとの制限が動作し、それも本番環境でのみ有効です。',
      declaredOff: 'サーバー構成でレート制限がオフになっています。',
      declared: (runs) => `代わりにサーバー構成の制限が動作します。アドレスごとに ${runs.window} 秒あたり ${runs.max} リクエスト`
        + `${runs.productionOnly ? '（本番環境のみ）' : ''}で、独自のルールを持たないすべてのパスに適用されます（認証ライブラリは`
        + 'サインイン、サインアップ、パスワードリセットに独自のルールを保持します）。',
      save: '値を保存すると、サインイン、サインアップ、パスワードリセット、招待の承諾、電話コードのエンドポイントに適用されます。',
    }),
  },
  'es-ES': {
    managedOffLabel: 'El inicio de sesión con correo y contraseña está desactivado en este entorno',
    managedOffText: 'Este entorno está gestionado en la nube y su implementación desactiva el inicio de sesión con '
      + 'correo y contraseña: las personas inician sesión mediante el proveedor de identidad de la organización que lo '
      + 'aloja, y la página de inicio de sesión no ofrece formulario de correo y contraseña. El interruptor de abajo no '
      + 'cambia eso, y un valor guardado como activado no se aplica.',
    differsLabel: (running) =>
      `El inicio de sesión con correo y contraseña está ${running ? 'activado' : 'desactivado'} en el sistema en ejecución`,
    differsText: 'El interruptor de abajo muestra el ajuste guardado, que no es lo que se ejecuta ahora mismo.',
    signupForcedOffLabel: 'El autorregistro está desactivado en este entorno',
    signupForcedOffText: 'La implementación de este entorno desactiva el autorregistro (solo inicio de sesión único, un '
      + 'entorno gestionado en la nube o la configuración del servidor): las personas se unen solo por '
      + 'invitación o mediante el proveedor de identidad, y la página de inicio de sesión no ofrece '
      + 'registro. El interruptor de abajo no cambia eso, y un valor guardado como activado no se aplica.',
    rateLimitLabel: 'El límite de frecuencia de autenticación mostrado abajo no se aplica',
    rateLimitText: rateLimitText({
      notApplied: (shown) => 'No hay nada guardado en los dos campos de límite de frecuencia de Antiabuso, así que el límite '
        + `que muestran (${shown.max} solicitudes cada ${shown.window} segundos) no se aplica.`,
      library: ' En su lugar se aplican los límites por ruta propios de la biblioteca de autenticación, y solo en producción.',
      declaredOff: ' La configuración del servidor desactiva el límite de frecuencia.',
      declared: (runs) => ` En su lugar se aplica el límite de la configuración del servidor: ${runs.max} solicitudes cada `
        + `${runs.window} segundos por dirección${runs.productionOnly ? ', solo en producción' : ''}, en toda ruta sin regla `
        + 'propia (la biblioteca de autenticación mantiene sus propias reglas para el inicio de sesión, el registro y el '
        + 'restablecimiento de contraseña).',
      save: ' Al guardar un valor, se aplica al inicio de sesión, el registro, el restablecimiento de contraseña, la '
        + 'aceptación de invitaciones y los endpoints de códigos por teléfono.',
    }),
  },
  ar: {
    managedOffLabel: 'تسجيل الدخول بالبريد الإلكتروني وكلمة المرور متوقف في هذه البيئة',
    managedOffText: 'هذه البيئة مُدارة سحابيًا ويُوقف نشرها تسجيل الدخول بالبريد الإلكتروني وكلمة المرور: يسجّل الأشخاص '
      + 'الدخول عبر موفّر الهوية للمؤسسة التي تستضيفها، ولا تعرض صفحة تسجيل الدخول نموذج البريد الإلكتروني وكلمة المرور. '
      + 'لا يغيّر المفتاح أدناه ذلك، ولا تُطبَّق القيمة المحفوظة مُفعّلة.',
    differsLabel: (running) =>
      `تسجيل الدخول بالبريد الإلكتروني وكلمة المرور ${running ? 'مُفعّل' : 'متوقف'} في النظام قيد التشغيل`,
    differsText: 'يعرض المفتاح أدناه الإعداد المحفوظ، وهو ليس ما يعمل الآن.',
    signupForcedOffLabel: 'التسجيل الذاتي متوقف في هذه البيئة',
    signupForcedOffText: 'يُوقف نشر هذه البيئة التسجيل الذاتي (تسجيل الدخول الموحّد فقط، أو بيئة مُدارة سحابيًا، أو إعدادات '
      + 'الخادم): ينضم الأشخاص بدعوة فقط أو عبر موفّر الهوية، ولا تعرض صفحة تسجيل الدخول خيار التسجيل. لا '
      + 'يغيّر المفتاح أدناه ذلك، ولا تُطبَّق القيمة المحفوظة مُفعّلة.',
    rateLimitLabel: 'حدّ معدل المصادقة المعروض أدناه غير مُطبَّق',
    rateLimitText: rateLimitText({
      notApplied: (shown) => 'لم يُحفظ أي شيء في حقلي حدّ المعدل ضمن «مكافحة إساءة الاستخدام»، لذا فإن الحدّ الذي يعرضانه '
        + `(${shown.max} طلبات كل ${shown.window} ثانية) غير مُطبَّق.`,
      library: ' بل تعمل حدود مكتبة المصادقة الخاصة بكل مسار، وفي بيئة الإنتاج فقط.',
      declaredOff: ' تُوقف إعدادات الخادم تحديد المعدل.',
      declared: (runs) => ` بل يعمل حدّ إعدادات الخادم: ${runs.max} طلبات كل ${runs.window} ثانية لكل عنوان`
        + `${runs.productionOnly ? '، في بيئة الإنتاج فقط' : ''}، على كل مسار ليست له قاعدة خاصة (تحتفظ مكتبة المصادقة `
        + 'بقواعدها الخاصة لتسجيل الدخول والتسجيل وإعادة تعيين كلمة المرور).',
      save: ' عند حفظ قيمة، تُطبَّق على تسجيل الدخول والتسجيل وإعادة تعيين كلمة المرور وقبول الدعوات ونقاط نهاية رموز الهاتف.',
    }),
  },
  fr: {
    managedOffLabel: 'La connexion par e-mail et mot de passe est désactivée sur cet environnement',
    managedOffText: 'Cet environnement est géré dans le cloud et son déploiement désactive la connexion par e-mail et '
      + 'mot de passe : on se connecte via le fournisseur d\'identité de l\'organisation qui l\'héberge, et la page de '
      + 'connexion ne propose aucun formulaire e-mail et mot de passe. L\'interrupteur ci-dessous n\'y change rien, et '
      + 'une valeur enregistrée activée n\'est pas appliquée.',
    differsLabel: (running) =>
      `La connexion par e-mail et mot de passe est ${running ? 'activée' : 'désactivée'} dans le système en cours d'exécution`,
    differsText: 'L\'interrupteur ci-dessous affiche le paramètre enregistré, qui n\'est pas ce qui s\'exécute en ce moment.',
    signupForcedOffLabel: 'L\'inscription libre est désactivée sur cet environnement',
    signupForcedOffText: 'Le déploiement de cet environnement désactive l\'inscription libre (authentification unique seule, '
      + 'environnement géré dans le cloud ou configuration du serveur) : on ne rejoint que sur invitation ou '
      + 'via le fournisseur d\'identité, et la page de connexion ne propose pas d\'inscription. '
      + 'L\'interrupteur ci-dessous n\'y change rien, et une valeur enregistrée activée n\'est pas appliquée.',
    rateLimitLabel: 'La limite de débit d\'authentification affichée ci-dessous n\'est pas appliquée',
    rateLimitText: rateLimitText({
      notApplied: (shown) => 'Rien n\'est enregistré pour les deux champs de limite de débit sous Anti-abus : la limite '
        + `qu'ils affichent (${shown.max} requêtes toutes les ${shown.window} secondes) n'est donc pas appliquée.`,
      library: ' Ce sont les limites par chemin propres à la bibliothèque d\'authentification qui s\'appliquent, et '
        + 'seulement en production.',
      declaredOff: ' La configuration du serveur désactive la limitation de débit.',
      declared: (runs) => ` C'est la limite de la configuration du serveur qui s'applique : ${runs.max} requêtes toutes les `
        + `${runs.window} secondes par adresse${runs.productionOnly ? ', seulement en production' : ''}, sur tout chemin sans `
        + 'règle propre (la bibliothèque d\'authentification garde ses propres règles pour la connexion, l\'inscription et '
        + 'la réinitialisation du mot de passe).',
      save: ' Une valeur enregistrée s\'applique à la connexion, à l\'inscription, à la réinitialisation du mot de passe, '
        + 'à l\'acceptation des invitations et aux points de terminaison des codes par téléphone.',
    }),
  },
  'pt-BR': {
    managedOffLabel: 'O login com e-mail e senha está desativado neste ambiente',
    managedOffText: 'Este ambiente é gerenciado na nuvem e sua implantação desativa o login com e-mail e senha: as '
      + 'pessoas entram pelo provedor de identidade da organização que o hospeda, e a página de login não oferece '
      + 'formulário de e-mail e senha. O interruptor abaixo não muda isso, e um valor salvo como ativado não é aplicado.',
    differsLabel: (running) => `O login com e-mail e senha está ${running ? 'ativado' : 'desativado'} no sistema em execução`,
    differsText: 'O interruptor abaixo mostra a configuração salva, que não é o que está em execução agora.',
    signupForcedOffLabel: 'O autocadastro está desativado neste ambiente',
    signupForcedOffText: 'A implantação deste ambiente desativa o autocadastro (somente login único, um ambiente gerenciado '
      + 'na nuvem ou a configuração do servidor): as pessoas entram apenas por convite ou pelo provedor de '
      + 'identidade, e a página de login não oferece cadastro. O interruptor abaixo não muda isso, e um '
      + 'valor salvo como ativado não é aplicado.',
    rateLimitLabel: 'O limite de taxa de autenticação mostrado abaixo não está aplicado',
    rateLimitText: rateLimitText({
      notApplied: (shown) => 'Nada está salvo nos dois campos de limite de taxa em Antiabuso, então o limite que eles mostram '
        + `(${shown.max} solicitações a cada ${shown.window} segundos) não está aplicado.`,
      library: ' Em vez disso, valem os limites por caminho da própria biblioteca de autenticação, e somente em produção.',
      declaredOff: ' A configuração do servidor desativa o limite de taxa.',
      declared: (runs) => ` Em vez disso, vale o limite da configuração do servidor: ${runs.max} solicitações a cada `
        + `${runs.window} segundos por endereço${runs.productionOnly ? ', somente em produção' : ''}, em todo caminho sem `
        + 'regra própria (a biblioteca de autenticação mantém suas próprias regras para login, cadastro e redefinição de senha).',
      save: ' Ao salvar um valor, ele é aplicado ao login, cadastro, redefinição de senha, aceitação de convites e aos '
        + 'endpoints de código por telefone.',
    }),
  },
  ru: {
    managedOffLabel: 'Вход по электронной почте и паролю отключён в этой среде',
    managedOffText: 'Эта среда управляется в облаке, и её развёртывание отключает вход по электронной почте и паролю: '
      + 'пользователи входят через поставщика удостоверений организации, которая её размещает, а страница входа не '
      + 'предлагает форму электронной почты и пароля. Переключатель ниже этого не меняет, а сохранённое значение '
      + '«включено» не применяется.',
    differsLabel: (running) => `В работающей системе вход по электронной почте и паролю ${running ? 'включён' : 'отключён'}`,
    differsText: 'Переключатель ниже показывает сохранённую настройку, а не то, что работает сейчас.',
    signupForcedOffLabel: 'Самостоятельная регистрация отключена в этой среде',
    signupForcedOffText: 'Развёртывание этой среды отключает самостоятельную регистрацию (только единый вход, облачная '
      + 'управляемая среда или конфигурация сервера): пользователи присоединяются только по приглашению или '
      + 'через поставщика удостоверений, а страница входа не предлагает регистрацию. Переключатель ниже '
      + 'этого не меняет, а сохранённое значение «включено» не применяется.',
    rateLimitLabel: 'Показанное ниже ограничение частоты для аутентификации не применяется',
    rateLimitText: rateLimitText({
      notApplied: (shown) => 'В двух полях ограничения частоты в разделе «Защита от злоупотреблений» ничего не сохранено, '
        + `поэтому показанный в них предел (${shown.max} запросов за ${shown.window} секунд) не применяется.`,
      library: ' Вместо него действуют собственные ограничения библиотеки аутентификации для отдельных путей, и только в '
        + 'рабочей среде.',
      declaredOff: ' Конфигурация сервера отключает ограничение частоты.',
      declared: (runs) => ` Вместо него действует ограничение из конфигурации сервера: ${runs.max} запросов за ${runs.window} `
        + `секунд для каждого адреса${runs.productionOnly ? ', только в рабочей среде' : ''}, на всех путях без собственного `
        + 'правила (библиотека аутентификации сохраняет свои правила для входа, регистрации и сброса пароля).',
      save: ' Сохранённое значение применяется ко входу, регистрации, сбросу пароля, принятию приглашений и конечным точкам '
        + 'кодов по телефону.',
    }),
  },
  de: {
    managedOffLabel: 'Die Anmeldung mit E-Mail und Passwort ist in dieser Umgebung aus',
    managedOffText: 'Diese Umgebung wird in der Cloud verwaltet, und ihre Bereitstellung schaltet die Anmeldung mit '
      + 'E-Mail und Passwort aus: Man meldet sich über den Identitätsanbieter der Organisation an, die sie hostet, und '
      + 'die Anmeldeseite bietet kein Formular für E-Mail und Passwort. Der Schalter unten ändert daran nichts, und ein '
      + 'auf an gespeicherter Wert wird nicht angewendet.',
    differsLabel: (running) => `Die Anmeldung mit E-Mail und Passwort ist im laufenden System ${running ? 'an' : 'aus'}`,
    differsText: 'Der Schalter unten zeigt die gespeicherte Einstellung, nicht das, was gerade läuft.',
    signupForcedOffLabel: 'Die Selbstregistrierung ist in dieser Umgebung aus',
    signupForcedOffText: 'Die Bereitstellung dieser Umgebung schaltet die Selbstregistrierung aus (nur Single Sign-on, eine '
      + 'in der Cloud verwaltete Umgebung oder die Serverkonfiguration): Man tritt nur auf Einladung oder '
      + 'über den Identitätsanbieter bei, und die Anmeldeseite bietet keine Registrierung. Der Schalter '
      + 'unten ändert daran nichts, und ein auf an gespeicherter Wert wird nicht angewendet.',
    rateLimitLabel: 'Das unten gezeigte Ratenlimit für die Authentifizierung wird nicht angewendet',
    rateLimitText: rateLimitText({
      notApplied: (shown) => 'Für die beiden Ratenlimit-Felder unter Missbrauchsschutz ist nichts gespeichert, daher wird das '
        + `dort gezeigte Limit (${shown.max} Anfragen pro ${shown.window} Sekunden) nicht angewendet.`,
      library: ' Stattdessen gelten die eigenen pfadbezogenen Limits der Authentifizierungsbibliothek, und nur in der Produktion.',
      declaredOff: ' Die Serverkonfiguration schaltet die Ratenbegrenzung aus.',
      declared: (runs) => ` Stattdessen gilt das Limit der Serverkonfiguration: ${runs.max} Anfragen pro ${runs.window} `
        + `Sekunden je Adresse${runs.productionOnly ? ', nur in der Produktion' : ''}, auf jedem Pfad ohne eigene Regel (die `
        + 'Authentifizierungsbibliothek behält ihre eigenen Regeln für Anmeldung, Registrierung und Passwortzurücksetzung).',
      save: ' Ein gespeicherter Wert gilt für Anmeldung, Registrierung, Passwortzurücksetzung, Annahme von Einladungen und die '
        + 'Telefoncode-Endpunkte.',
    }),
  },
  ko: {
    managedOffLabel: '이 환경에서는 이메일/비밀번호 로그인이 꺼져 있습니다',
    managedOffText: '이 환경은 클라우드에서 관리되며, 배포에서 이메일/비밀번호 로그인이 꺼져 있습니다. 사용자는 이 환경을 '
      + '호스팅하는 조직의 ID 공급자를 통해 로그인하며, 로그인 페이지에는 이메일/비밀번호 양식이 표시되지 않습니다. 아래 '
      + '스위치로는 이를 바꿀 수 없으며, 켜짐으로 저장된 값은 적용되지 않습니다.',
    differsLabel: (running) => `실행 중인 시스템에서 이메일/비밀번호 로그인이 ${running ? '켜져' : '꺼져'} 있습니다`,
    differsText: '아래 스위치는 저장된 설정을 표시하며, 현재 실제로 동작하는 상태와 다릅니다.',
    signupForcedOffLabel: '이 환경에서는 자체 가입이 꺼져 있습니다',
    signupForcedOffText: '이 환경의 배포에서 자체 가입이 꺼져 있습니다(싱글 사인온 전용, 클라우드 관리 환경 또는'
      + ' 서버 구성). 사용자는 초대 또는 ID 공급자를 통해서만 참여할 수 있으며, 로그인 페이'
      + '지에는 가입 입구가 표시되지 않습니다. 아래 스위치로는 이를 바꿀 수 없으며, 켜짐으로 저'
      + '장된 값은 적용되지 않습니다.',
    rateLimitLabel: '아래에 표시된 인증 속도 제한은 적용되지 않습니다',
    rateLimitText: rateLimitText({
      notApplied: (shown) => `'악용 방지' 아래 두 속도 제한 필드에 저장된 값이 없으므로, 표시된 상한(${shown.window}초당 `
        + `${shown.max}회 요청)은 적용되지 않습니다.`,
      library: ' 대신 인증 라이브러리 자체의 경로별 제한이 동작하며, 프로덕션 환경에서만 적용됩니다.',
      declaredOff: ' 서버 구성에서 속도 제한이 꺼져 있습니다.',
      declared: (runs) => ` 대신 서버 구성의 제한이 동작합니다. 주소별 ${runs.window}초당 ${runs.max}회 요청`
        + `${runs.productionOnly ? '(프로덕션 환경에서만)' : ''}이며, 자체 규칙이 없는 모든 경로에 적용됩니다(인증 라이브러리는 `
        + '로그인, 가입, 비밀번호 재설정에 자체 규칙을 유지합니다).',
      save: ' 값을 저장하면 로그인, 가입, 비밀번호 재설정, 초대 수락 및 전화 인증 코드 엔드포인트에 적용됩니다.',
    }),
  },
};

const COPY_LOCALES = Object.keys(AUTH_LIVE_STATUS_COPY);

/** The copy for a caller's locale: exact, then by language, else English. */
export function authLiveStatusCopy(locale: string | undefined): AuthLiveStatusCopy {
  const picked = locale ? resolveLocale(locale, COPY_LOCALES) : undefined;
  return AUTH_LIVE_STATUS_COPY[(picked ?? 'en') as SettingsCopyLocale];
}

/** The reading `bindAuthSettings` gives a resolved toggle: absent or unreadable reads on, the manifest default. */
function shownToggle(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.toLowerCase() !== 'false';
  if (typeof value === 'number') return value !== 0;
  return true;
}

/**
 * The statement, or `undefined` when the switch and the running value agree
 * (nothing to state: the page already says what runs).
 */
export function describeEmailPasswordLiveStatus(input: EmailPasswordLiveInput): AuthLiveStatus | undefined {
  const shown = shownToggle(input.shown?.value);
  if (shown === input.running) return undefined;
  const copy = authLiveStatusCopy(input.locale);
  if (!input.running && input.heldOffByHost) {
    // A value stored on that is not applied is the operator's to clear.
    return { label: copy.managedOffLabel, bannerText: copy.managedOffText, bannerSeverity: 'warning' };
  }
  return { label: copy.differsLabel(input.running), bannerText: copy.differsText, bannerSeverity: 'warning' };
}

/** What the self-registration statement is judged from, all read on the page request. */
export interface SignUpLiveInput {
  /** Whether self-registration runs: `!getPublicConfig().emailPassword.disableSignUp`. */
  running: boolean;
  /** `auth.signup_enabled` as the page reads it (`SettingsService.get`). */
  shown: { value?: unknown; source?: string } | undefined;
  /**
   * Whether the deployment turns self-registration off whatever is saved
   * (`AuthManager.resolveDisableSignUp(false)`: SSO-only, cloud-managed, or
   * `OS_DISABLE_SIGNUP`).
   */
  forcedOff: boolean;
  /** `auth.email_password_enabled` as the page reads it: the switch is shown only while it is not off. */
  emailPasswordShown: { value?: unknown } | undefined;
  /** The caller's display language; a language with no entry is answered in English. */
  locale?: string;
}

/**
 * The self-registration statement, or `undefined` when there is nothing the
 * switch does not already say. With nothing stored the switch reads the
 * declaration, which already folds in a forced off
 * (`auth-settings-declared-defaults.ts`); what it cannot say is a value
 * stored on that the deployment overrides: the settings pass applies it and
 * the runtime still forces sign-up off. Stated only while the switch is on
 * the page (it is hidden while email and password is off).
 */
export function describeSignUpLiveStatus(input: SignUpLiveInput): AuthLiveStatus | undefined {
  if (shownToggle(input.emailPasswordShown?.value) === false) return undefined;
  if (!input.forcedOff || input.running || !shownToggle(input.shown?.value)) return undefined;
  const copy = authLiveStatusCopy(input.locale);
  return { label: copy.signupForcedOffLabel, bannerText: copy.signupForcedOffText, bannerSeverity: 'warning' };
}

/**
 * The auth library's reading of an absent `window` / `max`, used to state a
 * declared `rateLimit` that leaves one out as the instance runs it
 * (better-auth's `createAuthContext`: `window || 10`, `max || 100`).
 */
const LIBRARY_RATE_LIMIT_WINDOW = 10;
const LIBRARY_RATE_LIMIT_MAX = 100;

/** The declared `rateLimit` fields the statement reads; the rest only say where counters live. */
export interface DeclaredRateLimit {
  enabled?: boolean;
  window?: number;
  max?: number;
  customRules?: unknown;
}

/** What the rate-limit statement is judged from, all read on the page request. */
export interface RateLimitLiveInput {
  /** `auth.rate_limit_max` as the page reads it (`SettingsService.get`). */
  shownMax: { value?: unknown; source?: string } | undefined;
  /** `auth.rate_limit_window_seconds` as the page reads it. */
  shownWindow: { value?: unknown; source?: string } | undefined;
  /**
   * The deployment's declared `rateLimit` (`declaredAuthOptions.rateLimit`):
   * the block the auth instance receives while neither key resolves from
   * anything but the default (the settings pass hands it back on a clear).
   */
  declared: DeclaredRateLimit | undefined;
  /** The caller's display language; a language with no entry is answered in English. */
  locale?: string;
}

/** What the auth instance runs for a declared `rateLimit` while nothing is saved for the pair. */
export function rateLimitRunsWhileNothingSaved(declared: DeclaredRateLimit | undefined): RateLimitRuns {
  const statesALimit = declared !== undefined && (
    typeof declared.enabled === 'boolean'
    || typeof declared.window === 'number'
    || typeof declared.max === 'number'
    || declared.customRules !== undefined
  );
  if (!statesALimit) return { kind: 'library' };
  if (declared.enabled === false) return { kind: 'declared-off' };
  return {
    kind: 'declared',
    max: declared.max || LIBRARY_RATE_LIMIT_MAX,
    window: declared.window || LIBRARY_RATE_LIMIT_WINDOW,
    // The library turns an undeclared `enabled` on in production only.
    productionOnly: declared.enabled !== true,
  };
}

/** A resolved key the settings pass applies: anything but the default (`bindAuthSettings`'s `isExplicit`). */
function resolvesFromAValue(entry: { source?: string } | undefined): boolean {
  return (entry?.source ?? 'default') !== 'default';
}

function printed(value: unknown): string {
  return typeof value === 'number' || typeof value === 'string' ? String(value) : '';
}

/**
 * The rate-limit statement, or `undefined` once either key resolves from a
 * saved value or an `OS_*` override: the settings pass then writes the pair
 * the page shows as the per-endpoint cap (`auth-plugin.ts`, the
 * `rate_limit_max` branch), so the fields already say what runs. While
 * neither does, the fields read the manifest default, which no request is
 * held to: no single number states what runs (`AUTH_KEYS_NOT_DECLARED`), so
 * this says it in words. An `info`, not a `warning`: nothing saved is being
 * ignored.
 */
export function describeRateLimitLiveStatus(input: RateLimitLiveInput): AuthLiveStatus | undefined {
  if (resolvesFromAValue(input.shownMax) || resolvesFromAValue(input.shownWindow)) return undefined;
  const copy = authLiveStatusCopy(input.locale);
  const shown = { max: printed(input.shownMax?.value), window: printed(input.shownWindow?.value) };
  return {
    label: copy.rateLimitLabel,
    bannerText: copy.rateLimitText(shown, rateLimitRunsWhileNothingSaved(input.declared)),
    bannerSeverity: 'info',
  };
}

/**
 * One banner heads the page (the settings service takes one statement per
 * namespace): the first statement's title, every statement's body in order.
 * `undefined` when there is nothing to state.
 */
export function combineAuthLiveStatus(
  statements: ReadonlyArray<AuthLiveStatus | undefined>,
): AuthLiveStatus | undefined {
  const present = statements.filter((statement): statement is AuthLiveStatus => statement !== undefined);
  if (present.length <= 1) return present[0];
  return {
    label: present[0].label,
    // The title on a line of its own: no stop to write after it, in any language.
    bannerText: present.map((statement) => `**${statement.label}**\n\n${statement.bannerText}`).join('\n\n'),
    bannerSeverity: present.some((statement) => statement.bannerSeverity === 'warning') ? 'warning' : 'info',
  };
}
