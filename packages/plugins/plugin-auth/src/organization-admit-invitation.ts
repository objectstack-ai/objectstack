// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /api/v1/auth/organization/admit-invitation` — a platform administrator
 * adds the person a pending invitation names, who already has an account, to
 * the invitation's organization, and the invitation ends `accepted`.
 *
 * ── Why this door exists ────────────────────────────────────────────────────
 *
 * Accepting an invitation needs a verified address, on every deployment
 * (`invitation-accept-verified-email.ts`). On a deployment that delivers no
 * mail, an invitee who registered from the link cannot verify, so they cannot
 * accept, and the invitation stays pending. ADR-0093's D1 amendment names the
 * second way in: such an account "joins by accepting the invitation once its
 * address is verified … or a platform administrator adds it". `add-member`
 * already adds it, but leaves the invitation pending and skips what
 * acceptance does. This door is that second way, done as acceptance does it:
 * the `sys_invitation` row action 「直接加入组织」 ("Add to Organization
 * Directly") posts it.
 *
 * ── What it writes, and in what order ───────────────────────────────────────
 *
 * The order is the vendor's own accept route's
 * (`dist/plugins/organization/routes/crud-invites.mjs`, `acceptInvitation`):
 *
 *  1. The invitation moves `pending` → `accepted` with a guarded write
 *     (`incrementOne` with `status: 'pending'` in its `where`, the call the
 *     vendor's `updateInvitation({ fromStatus: 'pending' })` makes). A row
 *     that left `pending` meanwhile, accepted by the invitee, canceled or
 *     admitted by another administrator, is not touched and the door refuses.
 *  2. The membership is written by the vendor's server-only
 *     `auth.api.addMember`, with the invitation's role, organization and team.
 *     Its own checks stay the vendor's (already a member, membership limit,
 *     team lookup, member hooks), as on `add-member`.
 *  3. When `addMember` refuses or fails, the invitation is moved back
 *     `accepted` → `pending` (guarded the same way), as the vendor's accept
 *     route compensates; a compensation that fails too is logged at error
 *     level, because the row then reads accepted with no membership.
 *  4. The accept-time effects run: the ADR-0105 D8 placement and the host's
 *     `onInvitationAccepted`. They run through the registered
 *     `afterAcceptInvitation` hook itself (read off the organization plugin's
 *     options on the auth context), whose body is
 *     `applyInvitationAcceptedEffects` in `auth-manager-organization-plugin.ts`.
 *     So acceptance and admission share one follow-up, and a change to one
 *     reaches the other. A composition whose hook cannot be found is refused
 *     before anything is written.
 *
 * ⛔ It never writes the account's verified flag (the address stays
 * unproven, D1 amendment) and never edits a session: the admitted person's
 * open session keeps no organization until they sign in again (ADR-0093 D9,
 * the active organization is stamped when a session is created).
 *
 * ── Who may call it ─────────────────────────────────────────────────────────
 *
 * The mount in auth-plugin.ts runs the shared ADR-0068 platform-admin gate
 * (`gateAdmin`, the one `add-member` runs) before this handler, and opens the
 * attribution seam (`runAttributedToUser`), so the invitation write and the
 * membership row are both credited to the acting administrator.
 *
 * ── Refusals, in order (ADR-0112 codes; nothing is written by any) ──────────
 *
 *  - cloud-managed: `409 RESOURCE_CONFLICT`, as `accept-invitation` is
 *    refused there (`cloud-managed.ts`): membership is the hosting
 *    organisation's;
 *  - the organization plugin or its accept hook is absent: `501 NOT_IMPLEMENTED`;
 *  - no `invitationId`: `400 MISSING_REQUIRED_FIELD`;
 *  - no such invitation: `404 RECORD_NOT_FOUND`;
 *  - not pending, or past `expires_at`: `409 RESOURCE_CONFLICT`;
 *  - more than one team named: `409 RESOURCE_CONFLICT` (`addMember` places in
 *    one team; the vendor's invite route accepts a list);
 *  - no account uses the address: `404 RESOURCE_NOT_FOUND`, naming the way
 *    out this stack offers (Create User where the admin plugin mounts it,
 *    otherwise the invitation's own link), with a `userMessage` in the
 *    request's language (`NO_ACCOUNT_COPY`);
 *  - the vendor's verdicts from `addMember`, forwarded with their code and
 *    status; `USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION` carries a message
 *    naming Cancel Invitation as the way to clear the row.
 */

import { isCloudManaged, pickSentenceLocale } from '@objectstack/core';
import { inProcessSessionReadInput } from '@objectstack/types';
import { InvitationStatus } from '@objectstack/spec/identity';
import { mapAuthApiError, type EndpointResult } from './admin-user-endpoints.js';
import { CLOUD_MANAGED_REFUSAL_CODE, CLOUD_MANAGED_REFUSAL_STATUS } from './cloud-managed.js';
import { isBeforeExpiry } from './invitation-link-action.js';
import type { AddMemberCapableApi } from './organization-add-member.js';
import type { InvitationAcceptedEffectsInput } from './auth-manager-organization-plugin.js';
import { readJsonRequestBody } from './request-json-body.js';

/** The better-auth model name of `sys_invitation`. */
const INVITATION_MODEL = 'invitation';

/** The vendor's verdict for an account that already belongs to the organization. */
export const ALREADY_A_MEMBER_CODE = 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION';

/** Which way out the no-account refusal names. */
type NoAccountWayOut = 'createUser' | 'fromLink';

/**
 * The no-account refusal in the administrator's words, one table per language
 * on the platform locale table, carried as the refusal's `userMessage`
 * (`ApiErrorSchema.userMessage`): the Console shows it in place of `message`,
 * which keeps the English for logs and developers (`en` below).
 *
 * Two ways out, because Create User is not on every stack: its door
 * (`/admin/create-user`) calls the better-auth admin plugin's `createUser`,
 * so the `create_user` action is offered only where that plugin is mounted
 * (`requiresFeature: 'admin'`) and not cloud-managed (this door refuses a
 * cloud-managed stack before it gets here). `createUser` names it beside the
 * invitation's link; `fromLink` names the link alone, which works on every
 * stack: the person signs up there, or signs in first (through single sign-on
 * on an SSO-only stack), and accepts. Create User keeps each pack's label.
 */
const NO_ACCOUNT_COPY = {
  en: {
    createUser:
      'No account is registered with this email address yet, so the person cannot be added directly. '
      + 'Use Create User to create an account for them, or ask them to accept the invitation from its link. '
      + 'Nothing was written.',
    fromLink:
      'No account is registered with this email address yet, so the person cannot be added directly. '
      + 'Ask them to accept the invitation from its link, where they sign up or sign in first. Nothing was written.',
  },
  'zh-Hans': {
    createUser: '这个邮箱还没有注册账号，因此无法直接加入组织。请用“创建用户”为对方创建账号，或请对方通过邀请链接接受邀请。未做任何更改。',
    fromLink: '这个邮箱还没有注册账号，因此无法直接加入组织。请对方通过邀请链接接受邀请：先在链接中注册或登录，再接受邀请。未做任何更改。',
  },
  'zh-Hant': {
    createUser: '這個電子郵件還沒有註冊帳號，因此無法直接加入組織。請用「建立使用者」為對方建立帳號，或請對方透過邀請連結接受邀請。未做任何變更。',
    fromLink: '這個電子郵件還沒有註冊帳號，因此無法直接加入組織。請對方透過邀請連結接受邀請：先在連結中註冊或登入，再接受邀請。未做任何變更。',
  },
  es: {
    createUser:
      'Todavía no hay ninguna cuenta registrada con esta dirección de correo, así que no se puede añadir a la persona directamente. '
      + 'Use «Crear usuario» para crearle una cuenta, o pídale que acepte la invitación desde su enlace. No se ha guardado nada.',
    fromLink:
      'Todavía no hay ninguna cuenta registrada con esta dirección de correo, así que no se puede añadir a la persona directamente. '
      + 'Pídale que acepte la invitación desde su enlace, donde primero se registra o inicia sesión. No se ha guardado nada.',
  },
  ar: {
    createUser:
      'لا يوجد حساب مسجّل بعنوان البريد الإلكتروني هذا بعد، لذا لا يمكن إضافة الشخص مباشرة. '
      + 'استخدم «إنشاء مستخدم» لإنشاء حساب له، أو اطلب منه قبول الدعوة من رابطها. لم يُحفظ أي شيء.',
    fromLink:
      'لا يوجد حساب مسجّل بعنوان البريد الإلكتروني هذا بعد، لذا لا يمكن إضافة الشخص مباشرة. '
      + 'اطلب منه قبول الدعوة من رابطها، حيث ينشئ حسابًا أو يسجّل الدخول أولًا. لم يُحفظ أي شيء.',
  },
  fr: {
    createUser:
      'Aucun compte n’est encore enregistré avec cette adresse e-mail : la personne ne peut donc pas être ajoutée directement. '
      + 'Utilisez « Créer un utilisateur » pour lui créer un compte, ou demandez-lui d’accepter l’invitation depuis son lien. '
      + 'Rien n’a été enregistré.',
    fromLink:
      'Aucun compte n’est encore enregistré avec cette adresse e-mail : la personne ne peut donc pas être ajoutée directement. '
      + 'Demandez-lui d’accepter l’invitation depuis son lien, où elle s’inscrit ou se connecte d’abord. Rien n’a été enregistré.',
  },
  'pt-BR': {
    createUser:
      'Ainda não há conta cadastrada com este endereço de e-mail, por isso a pessoa não pode ser adicionada diretamente. '
      + 'Use “Criar usuário” para criar uma conta para ela, ou peça que ela aceite o convite pelo link. Nada foi gravado.',
    fromLink:
      'Ainda não há conta cadastrada com este endereço de e-mail, por isso a pessoa não pode ser adicionada diretamente. '
      + 'Peça que ela aceite o convite pelo link, onde primeiro se cadastra ou entra. Nada foi gravado.',
  },
  ru: {
    createUser:
      'С этим адресом электронной почты ещё не зарегистрирован ни один аккаунт, поэтому человека нельзя добавить напрямую. '
      + 'Используйте «Создать пользователя», чтобы создать для него аккаунт, или попросите его принять приглашение по ссылке. '
      + 'Ничего не было сохранено.',
    fromLink:
      'С этим адресом электронной почты ещё не зарегистрирован ни один аккаунт, поэтому человека нельзя добавить напрямую. '
      + 'Попросите его принять приглашение по ссылке: там он сначала зарегистрируется или войдёт. Ничего не было сохранено.',
  },
  de: {
    createUser:
      'Mit dieser E-Mail-Adresse ist noch kein Konto registriert, daher kann die Person nicht direkt hinzugefügt werden. '
      + 'Legen Sie mit „Benutzer anlegen“ ein Konto für sie an, oder bitten Sie sie, die Einladung über ihren Link anzunehmen. '
      + 'Es wurde nichts gespeichert.',
    fromLink:
      'Mit dieser E-Mail-Adresse ist noch kein Konto registriert, daher kann die Person nicht direkt hinzugefügt werden. '
      + 'Bitten Sie sie, die Einladung über ihren Link anzunehmen; dort registriert sie sich zuerst oder meldet sich an. '
      + 'Es wurde nichts gespeichert.',
  },
  ja: {
    createUser:
      'このメールアドレスで登録されたアカウントはまだないため、直接追加できません。'
      + '「ユーザーを作成」でアカウントを作成するか、招待リンクから招待を承認するよう本人に依頼してください。何も変更されていません。',
    fromLink:
      'このメールアドレスで登録されたアカウントはまだないため、直接追加できません。'
      + '招待リンクから招待を承認するよう本人に依頼してください。リンク先で先にサインアップまたはサインインできます。何も変更されていません。',
  },
  ko: {
    createUser:
      '이 이메일 주소로 등록된 계정이 아직 없어 바로 추가할 수 없습니다. '
      + '\'사용자 만들기\'로 계정을 만들거나, 초대 링크에서 초대를 수락하도록 요청하세요. 아무것도 저장되지 않았습니다.',
    fromLink:
      '이 이메일 주소로 등록된 계정이 아직 없어 바로 추가할 수 없습니다. '
      + '초대 링크에서 초대를 수락하도록 요청하세요. 링크에서 먼저 가입하거나 로그인할 수 있습니다. 아무것도 저장되지 않았습니다.',
  },
} as const satisfies Record<string, Record<NoAccountWayOut, string>>;

const NO_ACCOUNT_LOCALES = Object.keys(NO_ACCOUNT_COPY) as (keyof typeof NO_ACCOUNT_COPY)[];

/**
 * The language ladder a request names: its `Accept-Language` tags in the
 * order sent (the Console sends its in-app language alone), quality weights
 * dropped. A request naming no language is answered in English.
 */
function requestLocales(request: Request): string[] {
  const header = request.headers.get('accept-language') ?? '';
  return header.split(',').map((part) => part.split(';')[0]!.trim()).filter((tag) => tag.length > 0 && tag !== '*');
}

/**
 * The no-account refusal: `404 RESOURCE_NOT_FOUND`, its English `message`
 * and its `userMessage` in the request's language, naming Create User only
 * where the stack offers it (`authApi.createUser`, the call its door makes).
 */
export function noAccountRefusal(request: Request, authApi: object): EndpointResult {
  const createUserOffered = typeof (authApi as { createUser?: unknown }).createUser === 'function';
  const which: NoAccountWayOut = createUserOffered ? 'createUser' : 'fromLink';
  const locale = pickSentenceLocale(requestLocales(request), NO_ACCOUNT_LOCALES);
  const refusal = refused(404, 'RESOURCE_NOT_FOUND', ADMIT_INVITATION_MESSAGES.noAccount(createUserOffered));
  const error = { ...refusal.body.error!, userMessage: NO_ACCOUNT_COPY[locale][which] };
  return { status: refusal.status, body: { ...refusal.body, error } };
}

/** The refusal sentences, kept together so the wording can be read in one place. */
export const ADMIT_INVITATION_MESSAGES = {
  cloudManaged:
    'This environment is cloud-managed: its members and their roles are managed in the organisation that hosts it, '
    + 'so an invitation cannot be admitted here. Add the person in that organisation instead. No membership was created.',
  pluginOff: 'The better-auth organization plugin is not enabled (auth.plugins.organization)',
  hookUnreachable:
    "The organization plugin's accept hook (afterAcceptInvitation) cannot be found, so the placement and the host "
    + 'callback an acceptance runs could not run here. Nothing was written.',
  missingId: 'Name the invitation to admit with invitationId.',
  notFound: (id: string) => `No invitation '${id}' exists.`,
  notPending: (status: string) =>
    `This invitation is no longer pending (it is ${status}). Refresh the page and try again. Nothing was written.`,
  expired:
    'This invitation has expired, so it cannot be admitted. Resend the invitation, then add the person again. '
    + 'Nothing was written.',
  severalTeams:
    'This invitation names more than one team, and adding a person directly places them in one team only, so it was '
    + 'not admitted. Ask the person to accept the invitation, or use Add Member and add the teams afterwards. '
    + 'Nothing was written.',
  noAccount: (createUserOffered: boolean) => NO_ACCOUNT_COPY.en[createUserOffered ? 'createUser' : 'fromLink'],
  alreadyMember:
    'The person this invitation names is already a member of this organization. '
    + 'Use Cancel Invitation to clear this invitation. Nothing was written.',
} as const;

/** One `where` clause of the better-auth adapter. */
interface AdapterWhere {
  field: string;
  value: unknown;
}

/** The better-auth adapter calls this door reads and writes through (`$context.adapter`). */
interface InvitationAdapter {
  findOne(args: { model: string; where: AdapterWhere[] }): Promise<any>;
  incrementOne(args: {
    model: string;
    where: AdapterWhere[];
    increment: Record<string, number>;
    set?: Record<string, unknown>;
  }): Promise<any>;
}

/** The slice of better-auth's `$context` this door reads. */
interface AdmitAuthContext {
  adapter?: Partial<InvitationAdapter>;
  internalAdapter?: { findUserByEmail?(email: string): Promise<{ user?: { id?: unknown } } | null> };
  options?: { plugins?: Array<{ id?: unknown; options?: any } | null | undefined> };
}

export interface OrganizationAdmitInvitationDeps {
  getAuthApi(): Promise<AddMemberCapableApi | Record<string, unknown>>;
  /** better-auth's `$context` (`AuthManager.getAuthContext`). */
  getAuthContext(): Promise<unknown>;
  /** The mount's logger: an unclassified failure and a failed compensation are handed here. */
  logger?: { warn(msg: string): void; error?(message: string, error?: Error): void };
}

const refused = (status: number, code: string, message: string): EndpointResult => ({
  status,
  body: { success: false, error: { code, message } },
});

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/**
 * The registered `afterAcceptInvitation` hook: the organization plugin's own
 * options, as the vendor's accept route calls them. `undefined` when the
 * composition carries no organization plugin or no such hook.
 */
export function resolveAcceptHook(
  context: unknown,
): ((input: InvitationAcceptedEffectsInput) => Promise<void>) | undefined {
  const plugins = (context as AdmitAuthContext | null)?.options?.plugins;
  const organization = (Array.isArray(plugins) ? plugins : []).find((p) => p?.id === 'organization');
  const hook = organization?.options?.organizationHooks?.afterAcceptInvitation;
  return typeof hook === 'function' ? hook : undefined;
}

/**
 * `POST /api/v1/auth/organization/admit-invitation` — the caller is already
 * gated (platform admin only) and attributed; see the module header.
 */
export async function runOrganizationAdmitInvitation(
  deps: OrganizationAdmitInvitationDeps,
  request: Request,
): Promise<EndpointResult> {
  if (isCloudManaged()) {
    return refused(CLOUD_MANAGED_REFUSAL_STATUS, CLOUD_MANAGED_REFUSAL_CODE, ADMIT_INVITATION_MESSAGES.cloudManaged);
  }

  // Capability before body validation (ADR-0112 ordering), as add-member.
  const authApi = (await deps.getAuthApi()) as Partial<AddMemberCapableApi>;
  const context = (await deps.getAuthContext()) as AdmitAuthContext | null;
  const adapter = context?.adapter;
  const findUserByEmail = context?.internalAdapter?.findUserByEmail;
  if (
    typeof authApi.addMember !== 'function'
    || typeof adapter?.findOne !== 'function'
    || typeof adapter.incrementOne !== 'function'
    || typeof findUserByEmail !== 'function'
  ) {
    return refused(501, 'NOT_IMPLEMENTED', ADMIT_INVITATION_MESSAGES.pluginOff);
  }
  const acceptHook = resolveAcceptHook(context);
  if (!acceptHook) return refused(501, 'NOT_IMPLEMENTED', ADMIT_INVITATION_MESSAGES.hookUnreachable);

  const reading = await readJsonRequestBody(request);
  if (!reading.ok) return refused(400, 'INVALID_FORMAT', reading.message);
  const body = reading.body && typeof reading.body === 'object' ? (reading.body as Record<string, unknown>) : {};
  const invitationId = nonEmptyString(body.invitationId);
  if (!invitationId) return refused(400, 'MISSING_REQUIRED_FIELD', ADMIT_INVITATION_MESSAGES.missingId);

  const byId: AdapterWhere = { field: 'id', value: invitationId };
  const invitation = await adapter.findOne({ model: INVITATION_MODEL, where: [byId] });
  if (!invitation) return refused(404, 'RECORD_NOT_FOUND', ADMIT_INVITATION_MESSAGES.notFound(invitationId));
  if (invitation.status !== InvitationStatus.enum.pending) {
    return refused(409, 'RESOURCE_CONFLICT', ADMIT_INVITATION_MESSAGES.notPending(String(invitation.status)));
  }
  if (!isBeforeExpiry(invitation.expiresAt)) {
    return refused(409, 'RESOURCE_CONFLICT', ADMIT_INVITATION_MESSAGES.expired);
  }
  const teamIds = (nonEmptyString(invitation.teamId) ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  if (teamIds.length > 1) return refused(409, 'RESOURCE_CONFLICT', ADMIT_INVITATION_MESSAGES.severalTeams);

  const email = nonEmptyString(invitation.email);
  const found = email ? await findUserByEmail.call(context!.internalAdapter, email) : null;
  const userId = nonEmptyString(found?.user?.id);
  if (!found || !userId) return noAccountRefusal(request, authApi);

  // 1. Claim the invitation, guarded on `pending` (the vendor's order).
  const claimed = await adapter.incrementOne({
    model: INVITATION_MODEL,
    where: [byId, { field: 'status', value: InvitationStatus.enum.pending }],
    increment: {},
    set: { status: InvitationStatus.enum.accepted },
  });
  if (!claimed) {
    const now = await adapter.findOne({ model: INVITATION_MODEL, where: [byId] });
    return refused(409, 'RESOURCE_CONFLICT', ADMIT_INVITATION_MESSAGES.notPending(String(now?.status ?? 'gone')));
  }

  // 2. The membership, through the vendor's own server-only endpoint.
  let member: Record<string, unknown> | null;
  try {
    member = await authApi.addMember({
      body: {
        userId,
        role: invitation.role,
        organizationId: invitation.organizationId,
        ...(teamIds.length === 1 ? { teamId: teamIds[0] } : {}),
      },
      ...inProcessSessionReadInput(request.headers),
    });
  } catch (error) {
    // 3. Compensate, as the vendor's accept route does, then answer the verdict.
    await releaseClaim(adapter as InvitationAdapter, byId, deps.logger);
    const answer = mapAuthApiError(error, 'organization/admit-invitation failed', deps.logger);
    const envelope = (answer.body as { error?: { code?: string; message?: string } }).error;
    // The vendor's verdict keeps its code and status; only its sentence is
    // replaced, so the administrator is told how to clear the row.
    if (envelope?.code === ALREADY_A_MEMBER_CODE) {
      return {
        status: answer.status,
        body: { ...answer.body, error: { ...envelope, code: envelope.code, message: ADMIT_INVITATION_MESSAGES.alreadyMember } },
      };
    }
    return answer;
  }

  // 4. The accept-time effects, through the accept hook itself. Failure-isolated
  // inside (`applyInvitationAcceptedEffects`), as on acceptance.
  const accepted = { ...invitation, ...claimed, status: InvitationStatus.enum.accepted };
  await acceptHook({
    invitation: accepted,
    member: member ?? undefined,
    user: found.user,
    organization: { id: invitation.organizationId },
  });

  return { status: 200, body: { success: true, data: { email, invitation: accepted, member: member ?? null } } };
}

/**
 * Move a claimed invitation back to `pending`, guarded on `accepted`. A
 * failure here leaves the row reading accepted with no membership behind it,
 * which looks normal from the outside, so it is logged at error level, once,
 * with the remedy.
 */
async function releaseClaim(
  adapter: InvitationAdapter,
  byId: AdapterWhere,
  logger: OrganizationAdmitInvitationDeps['logger'],
): Promise<void> {
  try {
    await adapter.incrementOne({
      model: INVITATION_MODEL,
      where: [byId, { field: 'status', value: InvitationStatus.enum.accepted }],
      increment: {},
      set: { status: InvitationStatus.enum.pending },
    });
  } catch (err) {
    const failure = err instanceof Error ? err : new Error(String(err));
    const message =
      `[AuthPlugin] organization/admit-invitation: adding the member failed, and invitation '${String(byId.value)}' `
      + 'could not be set back to pending, so it reads accepted with no membership behind it. Resend the invitation '
      + 'to issue a new one.';
    if (logger?.error) logger.error(message, failure);
    else logger?.warn(`${message} ${failure.message}`);
  }
}
