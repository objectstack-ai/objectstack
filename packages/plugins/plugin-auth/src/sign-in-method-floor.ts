// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The auth settings save keeps a way to sign in.
 *
 * Measured at `main` `b7075d9908`: Setup → Settings → Authentication, "Enable
 * email/password login" off, save — "Settings saved", while `socialProviders`
 * was empty and SSO off. From then on `POST /sign-in/email` answers 400
 * `EMAIL_PASSWORD_DISABLED` and the login page offers nothing that works, so
 * the next sign-out locks everyone out, the administrator included.
 *
 * `bindAuthSettings` applies a value AFTER it is stored, so a refusal there
 * leaves the console showing a saved value the runtime ignores. The refusal is
 * made at the save door instead: the settings service's write predicate
 * (`registerWritePredicate`), asked before any row is written. It refuses the
 * whole batch with `SETTINGS_VALIDATION` and an `invalid_value` field error at
 * the key, whose message says what to set up first.
 *
 * ## What counts as another way in
 *
 * What the login page still offers with email and password off — the facts its
 * "no sign-in method is available" state reads — plus the one path the host
 * states:
 *
 *   - a social or OIDC provider in force (`getPublicConfig().socialProviders`)
 *     whose credential pair resolves: a non-blank `clientId` AND `clientSecret`
 *     in the configuration it came from. A provider listed without them draws a
 *     button that signs nobody in, so it does not count;
 *   - enterprise SSO switched on AND at least one `sys_sso_provider` row. The
 *     switch alone signs nobody in, and a store that cannot be read proves no
 *     row, so neither counts ({@link probeSsoProvidersPresence});
 *   - phone-number sign-in (`features.phoneNumber`): better-auth serves phone
 *     plus password with email and password off, and the code sign-in when SMS
 *     can deliver;
 *   - a host sign-in handoff the host declared (`hostSignInHandoff`).
 *
 * Not counted: `ssoOnlyMode` alone (it says an identity provider is in front;
 * that provider is one of the above or nothing), and magic link and passkeys,
 * which no login page offers (`PUBLIC_AUTH_FEATURES_NOT_ADVERTISED`).
 *
 * The local sign-in path behind direct sign-in (`features.localSignIn`, served
 * only while direct sign-in is on): under `'off'` the page draws no local way
 * in, so the settings save, the provider delete and the boot report count
 * neither email and password nor phone sign-in there, on or not
 * ({@link pageOffersLocalSignIn}, the page's own predicate).
 *
 * ## The changes refused
 *
 *   - `email_password_enabled` off when nothing else is in force after the save;
 *   - with email and password off after the save, or not offered by the page
 *     (the local sign-in path `'off'`), the Google change that removes a Google
 *     provider in force and leaves nothing else: `google_enabled` off, or
 *     clearing a client credential that no environment variable and no stack
 *     config backs. Under `'off'` the refusal says so (`googleLocalOff`): the
 *     email-off copy's remedy, keep email and password on, does nothing there.
 *
 *   - on a cloud-managed runtime whose deployment declared email and password
 *     off, `email_password_enabled` turned on ({@link emailPasswordHeldOffByHost}):
 *     the host refuses every password door there, so the toggle would only
 *     advertise a form that signs nobody in. Judged before the rest, and under
 *     `'off'` too; there any other save of the key passes, since the host holds
 *     it off whatever is stored.
 *
 * Apart from that last case, under `'off'` the `email_password_enabled` key itself is never refused:
 * the page draws email and password neither way, so the save removes no way
 * in the page offers.
 *
 * Each is judged on the state AFTER the whole save (`batch`, every key the save
 * sets), not on one key against the rest as they stand: asked one key at a
 * time, `{ email_password_enabled: false, google_enabled: false }` on a
 * deployment with email and password plus Google passes both keys, since each
 * sees the other way in still standing, and writes both. So that batch is
 * refused, at both keys, and Google filled in together with email and password
 * turned off is accepted. A key the save does not set is read as it stands
 * (the running configuration, or for the `google_*` keys their resolved
 * settings); a key the save sets is read from the batch unless an environment
 * override is in force for it, which wins over what is saved; a cleared key
 * reads as its default (on, for both toggles), as the settings service's own
 * save-time view does — except that a cleared `email_password_enabled` reads
 * as the deployment's own declaration, which the settings pass hands the
 * running value back to (#30312): a deployment that declared email and
 * password off turns it off again with that clear.
 *
 * A deployment that stored the dead-end state before this check existed gets
 * back in with `OS_AUTH_EMAIL_PASSWORD_ENABLED=true`, the settings environment
 * override, which wins over the stored value, and a restart.
 *
 * ## The two doors that are not a settings save
 *
 * The same end state is reached without saving the auth settings, so the same
 * list of ways in is asked at two more places:
 *
 *   - **Deleting the last identity provider.** Setup's "Delete SSO Provider"
 *     posts better-auth's `/sso/delete-provider`. Measured on `main`
 *     `bfca0efb` with email and password off and one SAML provider as the only
 *     other way in: `200`, the row gone, and after sign-out every sign-in
 *     answered `400` or `404`. {@link ssoProviderDeleteRefusal} answers it
 *     from the global before-hook, ahead of the vendor's first write: `409
 *     DELETE_RESTRICTED` when the provider is the last row and nothing but
 *     enterprise SSO is in force, and `503 SERVICE_UNAVAILABLE` when the
 *     provider list cannot be read to tell. The data API is not a door: it
 *     refuses a delete on `sys_sso_provider` (`405`), and the object has no
 *     switch that disables a provider.
 *   - **A boot that serves no way in.** A redeploy whose configuration no
 *     longer declares the last provider (measured: Google declared by
 *     `GOOGLE_CLIENT_*`, dropped at the next boot) started clean and served
 *     nothing. Nothing is refused there: a provider can leave the
 *     configuration in many ways, and a deployment that delegates sign-in in a
 *     way this list does not count (`ssoOnlyMode` alone) must still boot. The
 *     boot says it once, at `error`, with the recovery
 *     ({@link reportIfNoSignInMethodAtBoot}).
 */

import { resolveLocale } from '@objectstack/core';
import type { SettingsCopyLocale } from './settings-copy-locale.js';
import type { StandardErrorCode } from '@objectstack/spec/api';
import {
  probeSsoProvidersPresence,
  type BootDiagnosticLogger,
  type BootProbeEngine,
  type BootStorePresence,
} from './boot-sign-in-reachability.js';
import { SSO_PROVIDER_OBJECT } from './sso-client-secret.js';
import { DIRECT_SIGN_IN_ENV } from './direct-sign-in.js';

/** A way in other than email and password, as {@link otherSignInMethods} names it. */
export type OtherSignInMethod = 'social_provider' | 'enterprise_sso' | 'phone_number' | 'host_handoff';

/** The subset of `AuthManager.getPublicConfig()` read here. */
export interface SignInMethodConfigView {
  emailPassword?: { enabled?: boolean };
  socialProviders?: Array<{ id?: string; type?: string; enabled?: boolean }>;
  features?: { sso?: boolean; phoneNumber?: boolean; localSignIn?: 'hidden' | 'off' };
}

/**
 * Whether the sign-in page offers the local ways in (email and password, phone
 * sign-in): the page reads `features.localSignIn`, which `getPublicConfig()`
 * serves only while direct sign-in is on, and under `'off'` draws none of them.
 * The server's own password door is unchanged by it, but the floor counts what
 * the page offers, so a way in the page does not draw counts for nothing.
 */
export function pageOffersLocalSignIn(config: SignInMethodConfigView): boolean {
  return config.features?.localSignIn !== 'off';
}

/** Email and password is on AND the sign-in page offers it ({@link pageOffersLocalSignIn}). */
export function pageOffersEmailPassword(config: SignInMethodConfigView): boolean {
  return config.emailPassword?.enabled !== false && pageOffersLocalSignIn(config);
}

/** Live readers, asked at save time, never recorded at boot. */
export interface SignInMethodFloorDeps {
  publicConfig(): SignInMethodConfigView;
  /** The data engine `sys_sso_provider` is read from; `undefined` proves no row. */
  engine(): BootProbeEngine | undefined;
  hostSignInHandoff: boolean;
  /**
   * Whether Google was declared at boot (stack config, both `GOOGLE_CLIENT_*`
   * variables, or an `auth:configure` handler), so no settings credential is
   * what keeps it.
   */
  stackConfiguredGoogle(): boolean;
  /**
   * Whether a provider in force holds a credential pair: a non-blank `clientId`
   * AND `clientSecret` in the configuration it came from. Google added from the
   * settings has one by construction (the apply adds it only with both); a
   * provider of unknown origin does not count ({@link providerCredentialsFrom}).
   */
  providerHasCredentials(provider: { id: string; type: 'social' | 'oidc' }): boolean;
  env(): Record<string, string | undefined>;
  /**
   * [#30312] Whether the deployment itself declared email and password on (the
   * plugin options and `auth:configure`, before any setting): what a cleared
   * `email_password_enabled` hands the running value back to. Absent ⇒ on.
   */
  declaredEmailPasswordEnabled?(): boolean;
  /**
   * Whether this process is a cloud-managed environment (`isCloudManaged()`
   * from `@objectstack/core`), read per call. Absent ⇒ not managed.
   */
  cloudManaged?(): boolean;
}

const hasCredentialPair = (entry: unknown): boolean => {
  const { clientId, clientSecret } = (entry ?? {}) as { clientId?: unknown; clientSecret?: unknown };
  return typeof clientId === 'string' && clientId.trim() !== ''
    && typeof clientSecret === 'string' && clientSecret.trim() !== '';
};

/**
 * Whether each provider declared at boot (stack config, the env fallback, an
 * `auth:configure` handler) holds a credential pair, keyed `social:<id>` and
 * `oidc:<providerId>`: what {@link SignInMethodFloorDeps.providerHasCredentials}
 * answers from.
 */
export function providerCredentialIndex(socialProviders: unknown, oidcProviders: unknown): Map<string, boolean> {
  const index = new Map<string, boolean>();
  if (socialProviders && typeof socialProviders === 'object') {
    for (const [id, entry] of Object.entries(socialProviders as Record<string, unknown>)) {
      index.set(`social:${id}`, hasCredentialPair(entry));
    }
  }
  if (Array.isArray(oidcProviders)) {
    for (const entry of oidcProviders) {
      const id = (entry as { providerId?: unknown } | null)?.providerId;
      if (typeof id === 'string') index.set(`oidc:${id}`, hasCredentialPair(entry));
    }
  }
  return index;
}

/**
 * {@link SignInMethodFloorDeps.providerHasCredentials} over a boot index. A
 * provider the index holds answers for itself. Of the providers it does not
 * hold, an `oidcProviders` entry a plugin added after boot answers for itself
 * from `contributed` (`AuthManager.getContributedOidcProviders()`, read when
 * judged), and the social Google counts: the settings add it at runtime, and
 * only with a client ID and secret. Any other provider the boot did not declare
 * is unaccounted for, so it is not counted as a way in.
 */
export function providerCredentialsFrom(
  index: ReadonlyMap<string, boolean>,
  contributed?: readonly unknown[],
): SignInMethodFloorDeps['providerHasCredentials'] {
  const added = contributed?.length ? providerCredentialIndex(undefined, contributed) : undefined;
  return ({ id, type }) =>
    index.get(`${type}:${id}`) ?? added?.get(`${type}:${id}`) ?? (type === 'social' && id === 'google');
}

const isSettingsGoogle = (p: { id?: string; type?: string } | undefined): boolean =>
  p?.id === 'google' && p?.type !== 'oidc';

/** A provider listed in force that can sign anyone in (see {@link SignInMethodFloorDeps.providerHasCredentials}). */
function providerCounts(
  deps: SignInMethodFloorDeps,
  p: { id?: string; type?: string; enabled?: boolean } | undefined,
): boolean {
  if (!p || p.enabled === false || typeof p.id !== 'string') return false;
  return deps.providerHasCredentials({ id: p.id, type: p.type === 'oidc' ? 'oidc' : 'social' });
}

/**
 * The ways in besides email and password that are in force now. `withoutGoogle`
 * leaves the settings-managed Google provider out, to judge a save that may
 * remove or add it; `withoutEnterpriseSso` leaves enterprise SSO out (and reads
 * no provider row), for a caller that judges the provider rows itself;
 * `asThePageOffers` counts phone sign-in only when the sign-in page draws it
 * ({@link pageOffersLocalSignIn}).
 */
export async function otherSignInMethods(
  deps: SignInMethodFloorDeps,
  options: { withoutGoogle?: boolean; withoutEnterpriseSso?: boolean; asThePageOffers?: boolean } = {},
): Promise<OtherSignInMethod[]> {
  const config = deps.publicConfig();
  const methods: OtherSignInMethod[] = [];
  const providers = (config.socialProviders ?? []).filter(
    (p) => providerCounts(deps, p) && !(options.withoutGoogle && isSettingsGoogle(p)),
  );
  if (providers.length > 0) methods.push('social_provider');
  if (config.features?.phoneNumber === true && (!options.asThePageOffers || pageOffersLocalSignIn(config))) {
    methods.push('phone_number');
  }
  if (deps.hostSignInHandoff) methods.push('host_handoff');
  if (
    !options.withoutEnterpriseSso &&
    config.features?.sso === true &&
    (await probeSsoProvidersPresence(deps.engine())) === 'present'
  ) {
    methods.push('enterprise_sso');
  }
  return methods;
}

// ── Copy ─────────────────────────────────────────────────────────────────

interface SignInFloorCopy {
  emailPassword: string;
  google: string;
  /** The same Google change, while the sign-in page does not offer local sign-in. */
  googleLocalOff: string;
  /** Deleting the last identity provider ({@link ssoProviderDeleteRefusal}). */
  enterpriseSso: string;
  /** The same, while email and password is on but the sign-in page does not offer local sign-in. */
  enterpriseSsoLocalOff: string;
  /** The provider list could not be read to judge that delete. */
  enterpriseSsoUnverified: string;
  /**
   * Turning email and password on, on a cloud-managed runtime whose deployment
   * declared it off ({@link signInMethodFloorPredicate}).
   */
  managedEmailPassword: string;
}

/**
 * One entry per language on the platform locale table, the four served first
 * under their older codes ({@link SettingsCopyLocale}).
 */
export const SIGN_IN_FLOOR_COPY: Record<SettingsCopyLocale, SignInFloorCopy> = {
  en: {
    emailPassword:
      'Turning email and password off would leave no way to sign in, so everyone would be locked out, ' +
      'administrators included. Keep or set up another sign-in method, before or in this save: Google sign-in on ' +
      'this page (client ID and secret), another social or OIDC provider, an enterprise SSO identity provider, or ' +
      'phone-number sign-in.',
    google:
      'With email and password off, this change to Google would leave no way to sign in, so everyone would be ' +
      'locked out, administrators included. Keep email and password sign-in on, or set up another sign-in method, ' +
      'before or in this save.',
    googleLocalOff:
      'The sign-in page offers no local sign-in (the local sign-in path behind direct sign-in is off), so email and ' +
      'password does not count, and this change to Google would leave no way to sign in: everyone would be locked ' +
      'out, administrators included. Keep Google sign-in, set up another sign-in method before or in this save, or ' +
      'first set the local sign-in path back to hidden with email and password sign-in on.',
    enterpriseSso:
      'This is the last enterprise SSO identity provider, and with email and password off nothing else signs ' +
      'anyone in, so deleting it would lock everyone out, administrators included. First turn email and password ' +
      'sign-in back on, or register another identity provider or set up another sign-in method, then delete this one.',
    enterpriseSsoLocalOff:
      'This is the last enterprise SSO identity provider, and the sign-in page offers no local sign-in (the local ' +
      'sign-in path behind direct sign-in is off), so nothing else signs anyone in: deleting it would lock everyone ' +
      'out, administrators included. First register another identity provider, set up another sign-in method, or set ' +
      'the local sign-in path back to hidden with email and password sign-in on, then delete this one.',
    enterpriseSsoUnverified:
      'The identity provider was not deleted: the list of identity providers could not be read to confirm that ' +
      'another way to sign in remains, and the sign-in page offers no email and password sign-in, so this one may be ' +
      'the last. Try again once the database is reachable.',
    managedEmailPassword:
      'This environment is cloud-managed, and its deployment turns email and password sign-in off: people sign in ' +
      'through the identity provider of the organisation that hosts it, and every password sign-in is refused ' +
      'there. So email and password sign-in cannot be turned on here. Nothing was saved.',
  },
  'zh-CN': {
    emailPassword:
      '关闭邮箱/密码后将没有任何登录方式，所有人（包括管理员）都将无法登录。请在本次保存之前或同时保留或配置另一种登录方式：' +
      '本页的 Google 登录（客户端 ID 和密钥）、其他社交或 OIDC 登录、企业 SSO 身份提供方，或手机号登录。',
    google:
      '邮箱/密码登录关闭时，这项 Google 修改会导致没有任何登录方式，所有人（包括管理员）都将无法登录。' +
      '请保持邮箱/密码登录开启，或在本次保存之前或同时配置另一种登录方式。',
    googleLocalOff:
      '登录页不提供本地登录（直接登录的本地登录路径已关闭），邮箱/密码登录不算一种登录方式，这项 Google ' +
      '修改会导致没有任何登录方式，所有人（包括管理员）都将无法登录。请保留 Google ' +
      '登录、在本次保存之前或同时配置另一种登录方式，或先把本地登录路径改回 hidden 并开启邮箱/密码登录。',
    enterpriseSso:
      '这是最后一个企业 SSO 身份提供方，邮箱/密码登录又已关闭，没有其他登录方式，删除后所有人（包括管理员）都将无法登录。' +
      '请先重新开启邮箱/密码登录，或登记另一个身份提供方、配置另一种登录方式，然后再删除它。',
    enterpriseSsoLocalOff:
      '这是最后一个企业 SSO 身份提供方，而登录页不提供本地登录（直接登录的本地登录路径已关闭），没有其他登录方式，' +
      '删除后所有人（包括管理员）都将无法登录。请先登记另一个身份提供方、配置另一种登录方式，或把本地登录路径改回 hidden 并开启邮箱/密码登录，' +
      '然后再删除它。',
    enterpriseSsoUnverified:
      '身份提供方未删除：无法读取身份提供方列表来确认仍有其他登录方式，而登录页不提供邮箱/密码登录，它可能是最后一种。请在数据库可以访问时重试。',
    managedEmailPassword:
      '本环境由云端托管，其部署已关闭邮箱/密码登录：用户通过托管本环境的组织的身份提供方登录，所有密码登录在此都会被拒绝。因此无法在这里开启邮箱/密码登录。本次保存未生效。',
  },
  'ja-JP': {
    emailPassword:
      'メール/パスワードをオフにするとログイン方法がなくなり、管理者を含む全員がログインできなくなります。' +
      'この保存の前か同じ保存で、別のログイン方法を残すか設定してください（このページの Google ログイン' +
      '（クライアント ID とシークレット）、他のソーシャルまたは OIDC プロバイダー、エンタープライズ SSO の ID ' +
      'プロバイダー、または電話番号ログイン）。',
    google:
      'メール/パスワードログインがオフの状態でこの Google の変更を行うとログイン方法がなくなり、管理者を含む全員が' +
      'ログインできなくなります。メール/パスワードログインをオンのままにするか、この保存の前か同じ保存で別のログイン' +
      '方法を設定してください。',
    googleLocalOff:
      'ログインページはローカルログインを表示しません（ダイレクトサインインのローカルログインパスがオフ）。そのためメール/パスワードはログイン方法に数えられず、この ' +
      'Google の変更を行うとログイン方法がなくなり、管理者を含む全員がログインできなくなります。Google ' +
      'ログインを残すか、この保存の前か同じ保存で別のログイン方法を設定するか、先にローカルログインパスを hidden ' +
      'に戻してメール/パスワードログインをオンにしてください。',
    enterpriseSso:
      'これは最後のエンタープライズ SSO の ID プロバイダーで、メール/パスワードログインもオフのため他にログイン方法が' +
      'ありません。削除すると管理者を含む全員がログインできなくなります。先にメール/パスワードログインをオンに戻すか、' +
      '別の ID プロバイダーを登録するか別のログイン方法を設定してから削除してください。',
    enterpriseSsoLocalOff:
      'これは最後のエンタープライズ SSO の ID プロバイダーで、ログインページはローカルログインを表示しません（ダイレクト' +
      'サインインのローカルログインパスがオフ）。他にログイン方法がないため、削除すると管理者を含む全員がログインできなく' +
      'なります。先に別の ID プロバイダーを登録するか、別のログイン方法を設定するか、ローカルログインパスを hidden に戻してメール/パスワードログインをオンにしてから' +
      '削除してください。',
    enterpriseSsoUnverified:
      'ID プロバイダーは削除されませんでした。ID ' +
      'プロバイダーの一覧を読み取れず、他のログイン方法が残ることを確認できませんでした。ログインページはメール/パスワードログ' +
      'インを表示しないため、これが最後のログイン方法かもしれません。データベースに接続できるようになってから再試行してください。',
    managedEmailPassword:
      'この環境はクラウドで管理されており、デプロイでメールアドレスとパスワードによるサインインがオフになっています。利用者はこの環境をホストする組織の ID ' +
      'プロバイダーでサインインし、パスワードによるサインインはすべて拒否されます。そのため、ここでメールアドレスとパスワードによるサインインをオンにすることはできません。何も保存されていません。',
  },
  'es-ES': {
    emailPassword:
      'Desactivar el correo y la contraseña dejaría sin ninguna forma de iniciar sesión, así que todo el mundo ' +
      'quedaría fuera, incluidos los administradores. Mantenga o configure otro método de inicio de sesión, antes ' +
      'o en este mismo guardado: el inicio de sesión con Google de esta página (ID y secreto de cliente), otro ' +
      'proveedor social u OIDC, un proveedor de identidad de SSO empresarial o el inicio de sesión con número de ' +
      'teléfono.',
    google:
      'Con el correo y la contraseña desactivados, este cambio en Google dejaría sin ninguna forma de iniciar ' +
      'sesión, así que todo el mundo quedaría fuera, incluidos los administradores. Mantenga activado el inicio de ' +
      'sesión con correo y contraseña o configure otro método, antes o en este mismo guardado.',
    googleLocalOff:
      'La página de inicio de sesión no ofrece el inicio de sesión local (la ruta local del inicio de sesión directo ' +
      'está desactivada), así que el correo y la contraseña no cuentan, y este cambio en Google dejaría sin ninguna ' +
      'forma de iniciar sesión: todo el mundo quedaría fuera, incluidos los administradores. Mantenga el inicio de ' +
      'sesión con Google, configure otro método antes o en este mismo guardado, o vuelva primero a poner la ruta ' +
      'local en hidden con el inicio de sesión con correo y contraseña activado.',
    enterpriseSso:
      'Este es el último proveedor de identidad de SSO empresarial y, con el correo y la contraseña desactivados, ' +
      'nada más permite iniciar sesión, así que eliminarlo dejaría fuera a todo el mundo, incluidos los ' +
      'administradores. Vuelva a activar primero el inicio de sesión con correo y contraseña, o registre otro ' +
      'proveedor de identidad o configure otro método, y después elimine este.',
    enterpriseSsoLocalOff:
      'Este es el último proveedor de identidad de SSO empresarial y la página de inicio de sesión no ofrece el ' +
      'inicio de sesión local (la ruta local del inicio de sesión directo está desactivada), así que nada más permite ' +
      'iniciar sesión: eliminarlo dejaría fuera a todo el mundo, incluidos los administradores. Primero registre otro ' +
      'proveedor de identidad, configure otro método de inicio de sesión o vuelva a poner la ruta local en hidden con el correo y la contraseña activados, y ' +
      'después elimine este.',
    enterpriseSsoUnverified:
      'El proveedor de identidad no se ha eliminado: no se pudo leer la lista de proveedores de identidad para ' +
      'confirmar que queda otra forma de iniciar sesión y, como la página de inicio de sesión no ofrece el inicio de ' +
      'sesión con correo y contraseña, este podría ser el último. Vuelva a intentarlo cuando la base de datos esté ' +
      'disponible.',
    managedEmailPassword:
      'Este entorno está gestionado en la nube y su implementación desactiva el inicio de sesión con correo y ' +
      'contraseña: las personas inician sesión con el proveedor de identidad de la organización que lo aloja, y ' +
      'allí se rechaza todo inicio de sesión con contraseña. Por eso no se puede activar aquí el inicio de sesión ' +
      'con correo y contraseña. No se guardó nada.',
  },
  'zh-Hant': {
    emailPassword:
      '關閉電子郵件/密碼後將沒有任何登入方式，所有人（包括管理員）都將無法登入。請在本次儲存之前或同時保留或設定另一種登入方式：' +
      '本頁的 Google 登入（用戶端 ID 和密鑰）、其他社群或 OIDC 登入、企業 SSO 身分提供者，或手機號碼登入。',
    google:
      '電子郵件/密碼登入關閉時，這項 Google 變更會導致沒有任何登入方式，所有人（包括管理員）都將無法登入。' +
      '請保持電子郵件/密碼登入開啟，或在本次儲存之前或同時設定另一種登入方式。',
    googleLocalOff:
      '登入頁不提供本機登入（直接登入的本機登入路徑已關閉），電子郵件/密碼登入不算一種登入方式，這項 Google ' +
      '變更會導致沒有任何登入方式，所有人（包括管理員）都將無法登入。請保留 Google ' +
      '登入、在本次儲存之前或同時設定另一種登入方式，或先把本機登入路徑改回 hidden 並開啟電子郵件/密碼登入。',
    enterpriseSso:
      '這是最後一個企業 SSO 身分提供者，電子郵件/密碼登入又已關閉，沒有其他登入方式，刪除後所有人（包括管理員）都將無法登入。' +
      '請先重新開啟電子郵件/密碼登入，或登記另一個身分提供者、設定另一種登入方式，然後再刪除它。',
    enterpriseSsoLocalOff:
      '這是最後一個企業 SSO 身分提供者，而登入頁不提供本機登入（直接登入的本機登入路徑已關閉），沒有其他登入方式，' +
      '刪除後所有人（包括管理員）都將無法登入。請先登記另一個身分提供者、設定另一種登入方式，或把本機登入路徑改回 hidden 並開啟電子郵件/密碼登入，' +
      '然後再刪除它。',
    enterpriseSsoUnverified:
      '身分提供者未刪除：無法讀取身分提供者清單來確認仍有其他登入方式，而登入頁不提供電子郵件/密碼登入，它可能是最後一種。請在資料庫可以存取時重試。',
    managedEmailPassword:
      '本環境由雲端託管，其部署已關閉電子郵件／密碼登入：使用者透過託管本環境之組織的身分提供者登入，所有密碼登入在此都會被拒絕。因此無法在這裡開啟電子郵件／密碼登入。本次儲存未生效。',
  },
  ar: {
    emailPassword:
      'إيقاف البريد الإلكتروني وكلمة المرور لن يترك أي طريقة لتسجيل الدخول، فيُمنع الجميع من الدخول بمن فيهم ' +
      'المسؤولون. أبقِ طريقة أخرى لتسجيل الدخول أو اضبطها قبل هذا الحفظ أو ضمنه: تسجيل الدخول عبر Google في هذه ' +
      'الصفحة (معرّف العميل والسر)، أو موفّر اجتماعي أو OIDC آخر، أو موفّر هوية SSO مؤسسي، أو تسجيل الدخول برقم الهاتف.',
    google:
      'مع إيقاف البريد الإلكتروني وكلمة المرور، لن يترك هذا التغيير على Google أي طريقة لتسجيل الدخول، فيُمنع الجميع ' +
      'من الدخول بمن فيهم المسؤولون. أبقِ تسجيل الدخول بالبريد الإلكتروني وكلمة المرور مفعّلًا، أو اضبط طريقة أخرى ' +
      'لتسجيل الدخول قبل هذا الحفظ أو ضمنه.',
    googleLocalOff:
      'صفحة تسجيل الدخول لا تعرض تسجيل الدخول المحلي (مسار تسجيل الدخول المحلي خلف تسجيل الدخول المباشر متوقف)، فلا ' +
      'يُحتسب البريد الإلكتروني وكلمة المرور، ولن يترك هذا التغيير على Google أي طريقة لتسجيل الدخول، فيُمنع الجميع ' +
      'من الدخول بمن فيهم المسؤولون. أبقِ تسجيل الدخول عبر Google، أو اضبط طريقة أخرى لتسجيل الدخول قبل هذا الحفظ أو ' +
      'ضمنه، أو أعد أولًا مسار تسجيل الدخول المحلي إلى hidden مع تشغيل تسجيل الدخول بالبريد الإلكتروني وكلمة المرور.',
    enterpriseSso:
      'هذا آخر موفّر هوية SSO مؤسسي، ومع إيقاف البريد الإلكتروني وكلمة المرور لا شيء غيره يتيح لأحد تسجيل الدخول، ' +
      'لذا فإن حذفه سيمنع الجميع من الدخول بمن فيهم المسؤولون. أعد أولًا تفعيل تسجيل الدخول بالبريد الإلكتروني ' +
      'وكلمة المرور، أو سجّل موفّر هوية آخر أو اضبط طريقة أخرى لتسجيل الدخول، ثم احذف هذا الموفّر.',
    enterpriseSsoLocalOff:
      'هذا آخر موفّر هوية للدخول الموحّد المؤسسي، وصفحة تسجيل الدخول لا تعرض تسجيل الدخول المحلي (مسار تسجيل الدخول ' +
      'المحلي خلف تسجيل الدخول المباشر متوقف)، فلا شيء آخر يتيح تسجيل الدخول: حذفه سيمنع الجميع من الدخول، بمن فيهم ' +
      'المسؤولون. سجّل أولًا موفّر هوية آخر، أو أعدّ طريقة تسجيل دخول أخرى، أو أعد مسار تسجيل الدخول المحلي إلى hidden مع تشغيل تسجيل الدخول بالبريد الإلكتروني وكلمة المرور، ' +
      'ثم احذف هذا الموفّر.',
    enterpriseSsoUnverified:
      'لم يُحذف موفّر الهوية: تعذّرت قراءة قائمة موفّري الهوية للتأكد من بقاء طريقة أخرى لتسجيل الدخول، ولأن صفحة ' +
      'تسجيل الدخول لا تعرض تسجيل الدخول بالبريد الإلكتروني وكلمة المرور قد يكون هذا آخرها. أعد المحاولة عندما تصبح ' +
      'قاعدة البيانات متاحة.',
    managedEmailPassword:
      'هذه البيئة مُدارة سحابيًا، ونشرها يوقف تسجيل الدخول بالبريد الإلكتروني وكلمة المرور: يسجّل المستخدمون ' +
      'الدخول عبر موفّر الهوية الخاص بالمؤسسة التي تستضيفها، وكل تسجيل دخول بكلمة مرور مرفوض فيها. لذلك لا يمكن ' +
      'تفعيل تسجيل الدخول بالبريد الإلكتروني وكلمة المرور هنا. لم يُحفظ أي شيء.',
  },
  fr: {
    emailPassword:
      'Désactiver l’e-mail et le mot de passe ne laisserait aucun moyen de se connecter : tout le monde serait ' +
      'bloqué, administrateurs compris. Conservez ou configurez une autre méthode de connexion, avant ou dans cet ' +
      'enregistrement : la connexion Google de cette page (ID client et secret), un autre fournisseur social ou ' +
      'OIDC, un fournisseur d’identité SSO d’entreprise ou la connexion par numéro de téléphone.',
    google:
      'Avec l’e-mail et le mot de passe désactivés, cette modification de Google ne laisserait aucun moyen de se ' +
      'connecter : tout le monde serait bloqué, administrateurs compris. Laissez la connexion par e-mail et mot de ' +
      'passe activée, ou configurez une autre méthode de connexion, avant ou dans cet enregistrement.',
    googleLocalOff:
      'La page de connexion n’offre aucune connexion locale (le chemin de connexion locale derrière la connexion ' +
      'directe est désactivé) : l’e-mail et le mot de passe ne comptent donc pas, et cette modification de Google ne ' +
      'laisserait aucun moyen de se connecter : tout le monde serait bloqué, administrateurs compris. Conservez la ' +
      'connexion Google, configurez une autre méthode de connexion avant ou dans cet enregistrement, ou remettez ' +
      'd’abord le chemin de connexion locale à hidden avec la connexion par e-mail et mot de passe activée.',
    enterpriseSso:
      'C’est le dernier fournisseur d’identité SSO d’entreprise et, avec l’e-mail et le mot de passe désactivés, ' +
      'rien d’autre ne permet de se connecter : le supprimer bloquerait tout le monde, administrateurs compris. ' +
      'Réactivez d’abord la connexion par e-mail et mot de passe, ou enregistrez un autre fournisseur d’identité ou ' +
      'configurez une autre méthode de connexion, puis supprimez celui-ci.',
    enterpriseSsoLocalOff:
      'Ceci est le dernier fournisseur d\'identité SSO d\'entreprise, et la page de connexion n\'offre aucune ' +
      'connexion locale (le chemin de connexion locale derrière la connexion directe est désactivé) : rien d\'autre ne ' +
      'permet de se connecter, et le supprimer bloquerait tout le monde, administrateurs compris. Enregistrez d\'abord ' +
      'un autre fournisseur d\'identité, configurez une autre méthode de connexion ou remettez le chemin de connexion ' +
      'locale à hidden avec la connexion par e-mail et mot de passe activée, puis supprimez celui-ci.',
    enterpriseSsoUnverified:
      'Le fournisseur d’identité n’a pas été supprimé : la liste des fournisseurs d’identité n’a pas pu être lue ' +
      'pour vérifier qu’un autre moyen de connexion subsiste et, comme la page de connexion n’offre pas la connexion ' +
      'par e-mail et mot de passe, celui-ci est peut-être le dernier. Réessayez quand la base de données sera ' +
      'accessible.',
    managedEmailPassword:
      'Cet environnement est géré dans le cloud et son déploiement désactive la connexion par e-mail et mot de ' +
      'passe : les utilisateurs se connectent via le fournisseur d’identité de l’organisation qui l’héberge, et ' +
      'toute connexion par mot de passe y est refusée. La connexion par e-mail et mot de passe ne peut donc pas ' +
      'être activée ici. Rien n’a été enregistré.',
  },
  'pt-BR': {
    emailPassword:
      'Desativar o e-mail e a senha deixaria sem nenhuma forma de entrar, então todos ficariam bloqueados, inclusive os ' +
      'administradores. Mantenha ou configure outro método de login, antes ou neste mesmo salvamento: o login com ' +
      'Google desta página (ID e segredo do cliente), outro provedor social ou OIDC, um provedor de identidade de SSO ' +
      'corporativo ou o login por número de telefone.',
    google:
      'Com o e-mail e a senha desativados, esta alteração no Google deixaria sem nenhuma forma de entrar, então todos ' +
      'ficariam bloqueados, inclusive os administradores. Mantenha o login com e-mail e senha ativado ou configure ' +
      'outro método de login, antes ou neste mesmo salvamento.',
    googleLocalOff:
      'A página de login não oferece login local (o caminho de login local por trás do login direto está ' +
      'desativado), então o e-mail e a senha não contam, e esta alteração no Google deixaria sem nenhuma forma de ' +
      'entrar: todos ficariam bloqueados, inclusive os administradores. Mantenha o login com Google, configure outro ' +
      'método de login antes ou neste mesmo salvamento, ou volte primeiro o caminho de login local para hidden com o ' +
      'login por e-mail e senha ativado.',
    enterpriseSso:
      'Este é o último provedor de identidade de SSO corporativo e, com o e-mail e a senha desativados, nada mais ' +
      'permite entrar, então excluí-lo bloquearia todos, inclusive os administradores. Primeiro reative o login com ' +
      'e-mail e senha, ou cadastre outro provedor de identidade ou configure outro método de login, e depois exclua ' +
      'este.',
    enterpriseSsoLocalOff:
      'Este é o último provedor de identidade de SSO empresarial, e a página de login não oferece login local (o ' +
      'caminho de login local por trás do login direto está desativado), então nada mais permite entrar: excluí-lo ' +
      'deixaria todos de fora, incluindo os administradores. Primeiro registre outro provedor de identidade, configure ' +
      'outro método de login ou volte o caminho de login local para hidden com o login por e-mail e senha ativado, e depois exclua este.',
    enterpriseSsoUnverified:
      'O provedor de identidade não foi excluído: não foi possível ler a lista de provedores de identidade para ' +
      'confirmar que resta outra forma de entrar e, como a página de login não oferece login com e-mail e senha, ' +
      'este pode ser o último. Tente novamente quando o banco de dados estiver acessível.',
    managedEmailPassword:
      'Este ambiente é gerenciado na nuvem e sua implantação desativa o login com e-mail e senha: as pessoas ' +
      'entram pelo provedor de identidade da organização que o hospeda, e todo login com senha é recusado ali. Por ' +
      'isso, o login com e-mail e senha não pode ser ativado aqui. Nada foi salvo.',
  },
  ru: {
    emailPassword:
      'Если отключить вход по электронной почте и паролю, не останется ни одного способа входа, и доступ потеряют ' +
      'все, включая администраторов. Сохраните или настройте другой способ входа до этого сохранения или в нём же: ' +
      'вход через Google на этой странице (идентификатор и секрет клиента), другой социальный или OIDC-провайдер, ' +
      'корпоративный поставщик удостоверений SSO или вход по номеру телефона.',
    google:
      'При отключённом входе по электронной почте и паролю это изменение Google не оставит ни одного способа входа, ' +
      'и доступ потеряют все, включая администраторов. Оставьте вход по электронной почте и паролю включённым или ' +
      'настройте другой способ входа до этого сохранения или в нём же.',
    googleLocalOff:
      'Страница входа не предлагает локальный вход (локальный путь входа за прямым входом отключён), поэтому вход по ' +
      'электронной почте и паролю не учитывается, и это изменение Google не оставит ни одного способа входа: доступ ' +
      'потеряют все, включая администраторов. Оставьте вход через Google, настройте другой способ входа до этого ' +
      'сохранения или в нём же либо сначала верните локальному пути входа значение hidden с включённым входом по ' +
      'почте и паролю.',
    enterpriseSso:
      'Это последний корпоративный поставщик удостоверений SSO, а вход по электронной почте и паролю отключён, так ' +
      'что войти больше нечем: его удаление лишит доступа всех, включая администраторов. Сначала снова включите вход ' +
      'по электронной почте и паролю либо зарегистрируйте другого поставщика удостоверений или настройте другой ' +
      'способ входа, а затем удалите этого.',
    enterpriseSsoLocalOff:
      'Это последний поставщик удостоверений корпоративного SSO, а страница входа не предлагает локальный вход ' +
      '(локальный путь входа за прямым входом отключён), поэтому войти иначе невозможно: его удаление заблокирует всех, ' +
      'включая администраторов. Сначала зарегистрируйте другого поставщика удостоверений, настройте другой способ входа ' +
      'или верните локальному пути входа значение hidden с включённым входом по почте и паролю, а затем удалите этого.',
    enterpriseSsoUnverified:
      'Поставщик удостоверений не удалён: не удалось прочитать список поставщиков удостоверений, чтобы убедиться, ' +
      'что останется другой способ входа, а страница входа не предлагает вход по электронной почте и паролю, поэтому ' +
      'этот может быть последним. Повторите попытку, когда база данных станет доступна.',
    managedEmailPassword:
      'Эта среда управляется облаком, и её развёртывание отключает вход по электронной почте и паролю: ' +
      'пользователи входят через поставщика удостоверений организации, которая её размещает, а любой вход по ' +
      'паролю там отклоняется. Поэтому включить здесь вход по электронной почте и паролю нельзя. Ничего не ' +
      'сохранено.',
  },
  de: {
    emailPassword:
      'Wenn Sie E-Mail und Passwort ausschalten, bleibt keine Möglichkeit zur Anmeldung, und alle wären ' +
      'ausgesperrt, Administratoren eingeschlossen. Behalten oder richten Sie eine andere Anmeldemethode ein, vor ' +
      'oder in diesem Speichervorgang: die Google-Anmeldung auf dieser Seite (Client-ID und Secret), einen anderen ' +
      'Social- oder OIDC-Anbieter, einen Enterprise-SSO-Identitätsanbieter oder die Anmeldung per Telefonnummer.',
    google:
      'Bei ausgeschalteter Anmeldung mit E-Mail und Passwort ließe diese Änderung an Google keine Möglichkeit zur ' +
      'Anmeldung, und alle wären ausgesperrt, Administratoren eingeschlossen. Lassen Sie die Anmeldung mit E-Mail ' +
      'und Passwort eingeschaltet oder richten Sie vor oder in diesem Speichervorgang eine andere Anmeldemethode ein.',
    googleLocalOff:
      'Die Anmeldeseite bietet keine lokale Anmeldung an (der lokale Anmeldepfad hinter der Direktanmeldung ist ' +
      'aus), daher zählen E-Mail und Passwort nicht, und diese Änderung an Google ließe keine Möglichkeit zur ' +
      'Anmeldung: Alle wären ausgesperrt, Administratoren eingeschlossen. Behalten Sie die Google-Anmeldung, richten ' +
      'Sie vor oder in diesem Speichervorgang eine andere Anmeldemethode ein, oder setzen Sie zuerst den lokalen ' +
      'Anmeldepfad wieder auf hidden mit eingeschalteter Anmeldung per E-Mail und Passwort.',
    enterpriseSso:
      'Dies ist der letzte Enterprise-SSO-Identitätsanbieter, und bei ausgeschalteter Anmeldung mit E-Mail und ' +
      'Passwort meldet nichts anderes jemanden an. Ihn zu löschen würde daher alle aussperren, Administratoren ' +
      'eingeschlossen. Schalten Sie zuerst die Anmeldung mit E-Mail und Passwort wieder ein oder registrieren Sie ' +
      'einen anderen Identitätsanbieter bzw. richten Sie eine andere Anmeldemethode ein, und löschen Sie ihn dann.',
    enterpriseSsoLocalOff:
      'Dies ist der letzte Identitätsanbieter für Enterprise-SSO, und die Anmeldeseite bietet keine lokale Anmeldung ' +
      'an (der lokale Anmeldepfad hinter der Direktanmeldung ist aus), sodass sich niemand anders anmelden kann: Ihn zu ' +
      'löschen würde alle aussperren, Administratoren eingeschlossen. Registrieren Sie zuerst einen anderen ' +
      'Identitätsanbieter, richten Sie eine andere Anmeldemethode ein oder setzen Sie den lokalen Anmeldepfad wieder ' +
      'auf hidden mit eingeschalteter Anmeldung per E-Mail und Passwort, und löschen Sie diesen dann.',
    enterpriseSsoUnverified:
      'Der Identitätsanbieter wurde nicht gelöscht: Die Liste der Identitätsanbieter konnte nicht gelesen werden, um ' +
      'zu bestätigen, dass eine andere Anmeldemöglichkeit bleibt, und da die Anmeldeseite keine Anmeldung mit E-Mail ' +
      'und Passwort anbietet, ist dieser vielleicht der letzte. Versuchen Sie es erneut, sobald die Datenbank ' +
      'erreichbar ist.',
    managedEmailPassword:
      'Diese Umgebung wird in der Cloud verwaltet, und ihre Bereitstellung schaltet die Anmeldung mit E-Mail und ' +
      'Passwort aus: Benutzer melden sich über den Identitätsanbieter der Organisation an, die sie hostet, und ' +
      'jede Anmeldung mit Passwort wird dort abgelehnt. Die Anmeldung mit E-Mail und Passwort kann hier daher ' +
      'nicht eingeschaltet werden. Es wurde nichts gespeichert.',
  },
  ko: {
    emailPassword:
      '이메일/비밀번호를 끄면 로그인할 방법이 전혀 남지 않아 관리자를 포함한 모든 사람이 로그인할 수 없게 됩니다. ' +
      '이번 저장 전이나 이번 저장에서 다른 로그인 방법을 유지하거나 설정하세요. 이 페이지의 Google 로그인(클라이언트 ID와 ' +
      '시크릿), 다른 소셜 또는 OIDC 공급자, 엔터프라이즈 SSO ID 공급자, 또는 전화번호 로그인을 사용할 수 있습니다.',
    google:
      '이메일/비밀번호 로그인이 꺼진 상태에서 이 Google 변경을 저장하면 로그인할 방법이 전혀 남지 않아 관리자를 포함한 ' +
      '모든 사람이 로그인할 수 없게 됩니다. 이메일/비밀번호 로그인을 켜 두거나, 이번 저장 전이나 이번 저장에서 다른 ' +
      '로그인 방법을 설정하세요.',
    googleLocalOff:
      '로그인 페이지는 로컬 로그인을 제공하지 않습니다(직접 로그인의 로컬 로그인 경로가 꺼져 있음). 따라서 ' +
      '이메일/비밀번호는 로그인 방법으로 계산되지 않으며, 이 Google 변경을 저장하면 로그인할 방법이 전혀 ' +
      '남지 않아 관리자를 포함한 모든 사람이 로그인할 수 없게 됩니다. Google 로그인을 유지하거나, 이번 ' +
      '저장 전이나 이번 저장에서 다른 로그인 방법을 설정하거나, 먼저 로컬 로그인 경로를 hidden으로 ' +
      '되돌리고 이메일/비밀번호 로그인을 켜세요.',
    enterpriseSso:
      '이것은 마지막 엔터프라이즈 SSO ID 공급자이며, 이메일/비밀번호 로그인도 꺼져 있어 다른 로그인 방법이 없습니다. ' +
      '삭제하면 관리자를 포함한 모든 사람이 로그인할 수 없게 됩니다. 먼저 이메일/비밀번호 로그인을 다시 켜거나, 다른 ID ' +
      '공급자를 등록하거나 다른 로그인 방법을 설정한 뒤 이 공급자를 삭제하세요.',
    enterpriseSsoLocalOff:
      '이것은 마지막 엔터프라이즈 SSO ID 공급자이며, 로그인 페이지는 로컬 로그인을 제공하지 않습니다(직접 로그인의 로컬 ' +
      '로그인 경로가 꺼져 있음). 다른 로그인 방법이 없으므로 삭제하면 관리자를 포함한 모든 사람이 로그인할 수 없게 ' +
      '됩니다. 먼저 다른 ID 공급자를 등록하거나, 다른 로그인 방법을 설정하거나, 로컬 로그인 경로를 hidden으로 되돌리고 이메일/비밀번호 로그인을 켠 ' +
      '다음 이 공급자를 삭제하세요.',
    enterpriseSsoUnverified:
      'ID 공급자를 삭제하지 않았습니다. 다른 로그인 방법이 남아 있는지 확인하기 위해 ID 공급자 목록을 읽을 ' +
      '수 없었고, 로그인 페이지가 이메일/비밀번호 로그인을 제공하지 않으므로 이것이 마지막 방법일 수 있습니다. ' +
      '데이터베이스에 연결할 수 있게 되면 다시 시도하세요.',
    managedEmailPassword:
      '이 환경은 클라우드에서 관리되며, 배포에서 이메일/비밀번호 로그인이 꺼져 있습니다. 사용자는 이 환경을 호스팅하는 조직의 ID 공급자를 통해 로그인하며, 비밀번호 로그인은 모두 거부됩니다. ' +
      '따라서 여기서 이메일/비밀번호 로그인을 켤 수 없습니다. 아무것도 저장되지 않았습니다.',
  },
};

const COPY_LOCALES = Object.keys(SIGN_IN_FLOOR_COPY);

/** The copy for a caller's locale: exact, then by language, else English. */
export function signInFloorCopy(locale: string | undefined): SignInFloorCopy {
  const picked = locale ? resolveLocale(locale, COPY_LOCALES) : undefined;
  return SIGN_IN_FLOOR_COPY[(picked ?? 'en') as keyof typeof SIGN_IN_FLOOR_COPY];
}

// ── The predicates ───────────────────────────────────────────────────────

/** What the settings service asks a write predicate (the fields read here). */
export interface SignInFloorWriteInput {
  key: string;
  next: unknown;
  locale?: string;
  /** Every key the save sets (`SettingsWritePredicateInput.batch`); absent, this key alone. */
  batch?: Readonly<Record<string, unknown>>;
  /** The caller's settings context, handed back to {@link AuthSettingReader}. */
  ctx?: unknown;
}

/** A refusal, in the settings service's `SettingsWriteRefusal` shape. */
export interface SignInFloorRefusal {
  message: string;
  constraint:
    | { lastSignInMethod: 'email_password' | 'google' }
    | { cloudManaged: true; declaredEmailPassword: false };
}

/**
 * Whether email and password stays off whatever is stored: a cloud-managed
 * runtime ({@link SignInMethodFloorDeps.cloudManaged}) whose deployment
 * declared it off ({@link SignInMethodFloorDeps.declaredEmailPasswordEnabled}).
 * The host refuses every password door there (its relay answers each with a
 * conflict), so a stored or saved `email_password_enabled` that reads on would
 * only make `/auth/config` advertise a form that signs nobody in. The save
 * door refuses turning it on ({@link signInMethodFloorPredicate}), and the
 * settings pass does not apply a stored value that reads on (`bindAuthSettings`).
 * Self-hosted deployments, and a managed one that declared it on, keep the
 * toggle as before.
 */
export function emailPasswordHeldOffByHost(deps: Pick<SignInMethodFloorDeps, 'cloudManaged' | 'declaredEmailPasswordEnabled'>): boolean {
  return deps.cloudManaged?.() === true && deps.declaredEmailPasswordEnabled?.() === false;
}

/** Reads one resolved `auth` setting as it stands (`SettingsService.get`). */
export type AuthSettingReader = (
  key: string,
  ctx: unknown,
) => Promise<{ value?: unknown; source?: string } | undefined>;

/** The same reading `bindAuthSettings` gives a stored toggle. */
function readToggle(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.toLowerCase() !== 'false';
  if (typeof value === 'number') return value !== 0;
  return fallback;
}

const isBlank = (value: unknown): boolean =>
  value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

/** The credential keys, each with the env variable `bindAuthSettings` falls back to. */
const GOOGLE_CREDENTIAL_ENV: Record<string, string> = {
  google_client_id: 'GOOGLE_CLIENT_ID',
  google_client_secret: 'GOOGLE_CLIENT_SECRET',
};

const GOOGLE_KEYS = ['google_enabled', ...Object.keys(GOOGLE_CREDENTIAL_ENV)];

export const SIGN_IN_FLOOR_KEYS = ['email_password_enabled', ...GOOGLE_KEYS];

/**
 * A key's value once the save is written: an environment override in force
 * wins; else the batch's value (`null` = cleared); else the value as it stands.
 */
async function valueAfter(
  read: AuthSettingReader,
  input: SignInFloorWriteInput,
  batch: Readonly<Record<string, unknown>>,
  key: string,
): Promise<unknown> {
  const now = await read(key, input.ctx);
  if (now?.source === 'env') return now.value;
  if (Object.prototype.hasOwnProperty.call(batch, key)) return batch[key] ?? null;
  return now?.value;
}

/**
 * Whether the settings-managed Google provider is in force once the save is
 * written, by the rule `bindAuthSettings` applies: off when `google_enabled`
 * is off; else kept when declared at boot; else in force with a client ID and
 * secret, each from the setting or its `GOOGLE_CLIENT_*` variable. A save that
 * sets no `google_*` key leaves it as it stands.
 */
async function googleAfter(
  deps: SignInMethodFloorDeps,
  read: AuthSettingReader,
  input: SignInFloorWriteInput,
  batch: Readonly<Record<string, unknown>>,
  googleNow: boolean,
): Promise<boolean> {
  if (!GOOGLE_KEYS.some((k) => Object.prototype.hasOwnProperty.call(batch, k))) return googleNow;
  if (!readToggle(await valueAfter(read, input, batch, 'google_enabled'), true)) return false;
  if (deps.stackConfiguredGoogle()) return deps.providerHasCredentials({ id: 'google', type: 'social' });
  const env = deps.env();
  for (const [key, envName] of Object.entries(GOOGLE_CREDENTIAL_ENV)) {
    const value = await valueAfter(read, input, batch, key);
    if (isBlank(value) && isBlank(env[envName])) return false;
  }
  return true;
}

/**
 * The write predicate shared by {@link SIGN_IN_FLOOR_KEYS}. It refuses when the
 * state after the whole save leaves the sign-in page no email and password
 * ({@link pageOffersEmailPassword}: off, or the local sign-in path `'off'`) and
 * no other way in the page offers: at `email_password_enabled` when the save
 * turns it off (never under `'off'`, where that key changes nothing the page
 * draws), and at a `google_*` key when the save removes a Google provider that
 * was in force.
 *
 * Ahead of that, at `email_password_enabled` on a runtime where the host holds
 * email and password off ({@link emailPasswordHeldOffByHost}): a save of a value
 * that reads on. The settings service asks a predicate only about a change from
 * the value it resolves; with nothing stored that is the deployment's
 * declaration (off, `auth-settings-declared-defaults.ts`), so a save of on
 * reaches this refusal. The settings pass still keeps a row stored on before
 * this check from taking effect.
 */
export function signInMethodFloorPredicate(deps: SignInMethodFloorDeps, read: AuthSettingReader) {
  return async (input: SignInFloorWriteInput): Promise<SignInFloorRefusal | undefined> => {
    const { key, next, locale } = input;
    const batch = input.batch ?? { [key]: next };
    // A cloud-managed runtime whose deployment declared email and password
    // off: a save of a value that reads on is refused, whatever else is in
    // force. Any other save of the key (off, or a clear, which hands the value
    // back to the declaration) passes: the host holds it off either way, so it
    // removes no way in, and it is how a row stored on is put right.
    if (key === 'email_password_enabled' && emailPasswordHeldOffByHost(deps)) {
      if (!readToggle(next, false)) return undefined;
      return {
        message: signInFloorCopy(locale).managedEmailPassword,
        constraint: { cloudManaged: true, declaredEmailPassword: false },
      };
    }
    const config = deps.publicConfig();
    // The page draws no local way in under the local sign-in path `'off'`, so
    // email and password counts for nothing there, whatever this save sets it to.
    const localOffered = pageOffersLocalSignIn(config);
    if (!localOffered && key === 'email_password_enabled') return undefined;
    // Held off by the host, email and password stays off whatever the batch
    // says (the settings pass does not apply it), so it is no way in after it.
    const emailPasswordAfter = localOffered && !emailPasswordHeldOffByHost(deps)
      && (Object.prototype.hasOwnProperty.call(batch, 'email_password_enabled')
      ? readToggle(
        await valueAfter(read, input, batch, 'email_password_enabled'),
        deps.declaredEmailPasswordEnabled?.() ?? true,
      )
      : config.emailPassword?.enabled !== false);
    if (emailPasswordAfter) return undefined;
    const googleNow = (config.socialProviders ?? []).some((p) => isSettingsGoogle(p) && providerCounts(deps, p));
    if (key !== 'email_password_enabled' && !googleNow) return undefined;
    if ((await otherSignInMethods(deps, { withoutGoogle: true, asThePageOffers: true })).length > 0) return undefined;
    if (await googleAfter(deps, read, input, batch, googleNow)) return undefined;
    const copy = signInFloorCopy(locale);
    return key === 'email_password_enabled'
      ? { message: copy.emailPassword, constraint: { lastSignInMethod: 'email_password' } }
      : { message: localOffered ? copy.google : copy.googleLocalOff, constraint: { lastSignInMethod: 'google' } };
  };
}

/** The settings service surface this registers on (structural: no package edge). */
interface WritePredicateHost {
  registerWritePredicate(
    namespace: string,
    key: string,
    predicate: (input: SignInFloorWriteInput) => Promise<SignInFloorRefusal | undefined>,
  ): void;
  get(namespace: string, key: string, ctx?: unknown): Promise<{ value?: unknown; source?: string }>;
}

/**
 * Register the floor on the `settings` service. A service without write
 * predicates (or without `get`, which reads the keys a save leaves as they
 * stand) cannot refuse the save, which is said at `warn`; a key the service
 * does not carry cannot be saved, so there is nothing to guard and nothing said.
 */
export function registerSignInMethodFloor(
  settings: unknown,
  deps: SignInMethodFloorDeps,
  logger: { warn(message: string): void },
): void {
  const host = settings as Partial<WritePredicateHost> | undefined;
  if (typeof host?.registerWritePredicate !== 'function' || typeof host.get !== 'function') {
    logger.warn(
      '[auth] the settings service takes no write predicates, so saving the auth settings cannot refuse turning ' +
        'off the last sign-in method (auth.email_password_enabled, auth.google_*). Check another sign-in method ' +
        'is in force before turning email and password off.',
    );
    return;
  }
  const get = host.get.bind(host);
  const predicate = signInMethodFloorPredicate(deps, (key, ctx) => get('auth', key, ctx as never));
  for (const key of SIGN_IN_FLOOR_KEYS) {
    try {
      host.registerWritePredicate('auth', key, predicate);
    } catch {
      // No `auth` namespace or no such key on this service: nothing saves it.
    }
  }
}

// ── Door 1: deleting the last identity provider ─────────────────────────────

/** The better-auth endpoint Setup's "Delete SSO Provider" posts. */
export const SSO_PROVIDER_DELETE_PATH = '/sso/delete-provider';

/**
 * Whether a `sys_sso_provider` row other than `providerId` exists. One bounded
 * read of at most two rows answers it: the only way none of them is another
 * provider is that the table holds exactly the provider being deleted.
 * `absent` therefore means "`providerId` is the last row", and `not_found`
 * that the table holds no row at all, so the delete removes nothing (the
 * vendor answers it `404`). A read that fails, or no engine, is `unknown`.
 */
export async function probeOtherSsoProviders(
  engine: BootProbeEngine | undefined,
  providerId: string,
): Promise<BootStorePresence | 'not_found'> {
  if (!engine || typeof engine.find !== 'function') return 'unknown';
  try {
    const rows = await engine.find(SSO_PROVIDER_OBJECT, { limit: 2 }, { context: { isSystem: true } });
    if (rows.length === 0) return 'not_found';
    return rows.some((row) => row?.provider_id !== providerId) ? 'present' : 'absent';
  } catch {
    return 'unknown';
  }
}

/** The refusal of a `/sso/delete-provider` request; the caller throws it as better-auth's `APIError`. */
export interface SsoProviderDeleteRefusal {
  /** The better-auth status name. */
  status: 'CONFLICT' | 'SERVICE_UNAVAILABLE';
  code: StandardErrorCode;
  message: string;
  /** Set on the `409`: the way in the delete would remove, in the settings floor's vocabulary. */
  lastSignInMethod?: 'enterprise_sso';
}

/**
 * Whether deleting the identity provider `providerId` would leave no way to
 * sign in, asked before the vendor deletes anything. Nothing is refused while
 * the sign-in page offers email and password ({@link pageOffersEmailPassword}:
 * on, and the local sign-in path behind direct sign-in not `off`), while
 * enterprise SSO is not switched on (its rows then sign nobody in either way),
 * or while another way in the page offers counts ({@link otherSignInMethods},
 * enterprise SSO left out) or another provider row remains. Otherwise the delete would remove the last way in: `409
 * DELETE_RESTRICTED` (the standard code for a delete refused while something
 * depends on the row; `organization-delete.ts` answers the same), or `503
 * SERVICE_UNAVAILABLE` when the provider list cannot be read to tell, because a
 * guard that could not be evaluated does not pass.
 */
export async function ssoProviderDeleteRefusal(
  deps: SignInMethodFloorDeps,
  providerId: string,
  locale?: string,
): Promise<SsoProviderDeleteRefusal | undefined> {
  const config = deps.publicConfig();
  if (pageOffersEmailPassword(config)) return undefined;
  if (config.features?.sso !== true) return undefined;
  if ((await otherSignInMethods(deps, { withoutEnterpriseSso: true, asThePageOffers: true })).length > 0) return undefined;
  const others = await probeOtherSsoProviders(deps.engine(), providerId);
  if (others === 'present' || others === 'not_found') return undefined;
  const copy = signInFloorCopy(locale);
  if (others === 'unknown') {
    return { status: 'SERVICE_UNAVAILABLE', code: 'SERVICE_UNAVAILABLE', message: copy.enterpriseSsoUnverified };
  }
  return {
    status: 'CONFLICT',
    code: 'DELETE_RESTRICTED',
    // The page draws no local way in: turning email and password "back on" alone is no remedy.
    message: pageOffersLocalSignIn(config) ? copy.enterpriseSso : copy.enterpriseSsoLocalOff,
    lastSignInMethod: 'enterprise_sso',
  };
}

// ── Door 2: a boot that serves no way in ────────────────────────────────────

/** The grep token of the boot report, beside `no_sign_in_account_at_boot`. */
export const NO_SIGN_IN_METHOD_AT_BOOT = 'no_sign_in_method_at_boot';

/**
 * The boot report for a deployment that serves no way to sign in, or `null`.
 * It makes a positive claim only: the sign-in page does not offer email and
 * password ({@link pageOffersEmailPassword}: off, or the local sign-in path
 * behind direct sign-in is `off`), no other way in the page offers counts, and when enterprise SSO is switched on the provider table was READ
 * and holds no row. A provider table that cannot be read proves nothing either
 * way, so it stays silent, as `no_sign_in_account_at_boot` does on an
 * unanswered probe.
 */
export async function resolveNoSignInMethodReport(deps: SignInMethodFloorDeps): Promise<string | null> {
  const config = deps.publicConfig();
  if (pageOffersEmailPassword(config)) return null;
  if ((await otherSignInMethods(deps, { withoutEnterpriseSso: true, asThePageOffers: true })).length > 0) return null;
  if (config.features?.sso === true && (await probeSsoProvidersPresence(deps.engine())) !== 'absent') return null;
  if (!pageOffersLocalSignIn(config)) {
    // The sign-in page draws no local way in, whatever email and password says.
    return (
      `[auth] ${NO_SIGN_IN_METHOD_AT_BOOT}: this deployment serves NO way to sign in on its sign-in page, so nobody ` +
      'can sign in there, administrators included, while it keeps looking healthy. The local sign-in path behind ' +
      `direct sign-in is off (${DIRECT_SIGN_IN_ENV.localSignIn} or directSignIn.localSignIn), so the page offers no ` +
      'email and password and no phone sign-in, and no other sign-in method is in force: no social or OIDC provider ' +
      'with a client ID and secret, no enterprise SSO identity provider and no host sign-in handoff. Recover: set ' +
      `${DIRECT_SIGN_IN_ENV.localSignIn}=hidden` +
      (config.emailPassword?.enabled === false
        ? ' and OS_AUTH_EMAIL_PASSWORD_ENABLED=true (email and password sign-in is off too)'
        : '') +
      ' and restart (the page then offers email and password at /login?local=1), or restore the identity provider ' +
      'this configuration no longer declares. The boot continues.'
    );
  }
  return (
    `[auth] ${NO_SIGN_IN_METHOD_AT_BOOT}: this deployment serves NO way to sign in, so nobody can sign in, ` +
    'administrators included, while it keeps looking healthy. Email and password sign-in is off, and no other ' +
    'sign-in method is in force: no social or OIDC provider with a client ID and secret, no enterprise SSO identity ' +
    'provider, no phone-number sign-in and no host sign-in handoff. A provider the previous deployment declared ' +
    'may be gone from its configuration. Recover: set OS_AUTH_EMAIL_PASSWORD_ENABLED=true and restart (it overrides ' +
    'the stored auth.email_password_enabled), or restore the sign-in method this configuration no longer declares; ' +
    'then set up another sign-in method before turning email and password off again. The boot continues.'
  );
}

/**
 * Say {@link resolveNoSignInMethodReport} once, at `error` (or at `warn` on a
 * sink without `error`, the `boot-sign-in-reachability.ts` way). Never throws
 * and never refuses the boot. Answers the message it printed, or `null`.
 */
export async function reportIfNoSignInMethodAtBoot(
  deps: SignInMethodFloorDeps,
  logger?: BootDiagnosticLogger,
): Promise<string | null> {
  let message: string | null;
  try {
    message = await resolveNoSignInMethodReport(deps);
  } catch {
    return null;
  }
  if (!message || !logger) return message;
  try {
    if (typeof logger.error === 'function') logger.error(message);
    else logger.warn(message);
  } catch {
    // A sink that throws is not a reason to fail the boot.
  }
  return message;
}
