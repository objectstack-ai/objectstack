// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D6] The AI service account's lifecycle doors, after registration
 * and the first key (`service-account-doors.ts`):
 *
 *   POST /api/v1/auth/service-account/suspend      { userId, reason? }
 *   POST /api/v1/auth/service-account/resume       { userId }
 *   POST /api/v1/auth/service-account/set-owner    { userId, ownerId }
 *   POST /api/v1/auth/service-account/retire       { userId }
 *   POST /api/v1/auth/service-account/revoke-key   { keyId }
 *   POST /api/v1/auth/service-account/restore-key  { keyId }
 *
 * Every door reads its caller from the signed-in session the mount resolved,
 * as registration does: an API key never reaches them, the account's own
 * included, so an account can neither lift its own stop nor touch its own
 * keys. An id that is not an AI service account (a person's included) is
 * answered as an unknown one.
 *
 * ## Who may act
 *
 * | Door | The owner | An administrator of its organization | A platform administrator |
 * |:--|:--|:--|:--|
 * | suspend | yes | yes | yes |
 * | resume, set-owner, retire | no | yes | yes |
 * | revoke-key, restore-key | yes | yes | yes |
 *
 * The owner counts only while a member of the account's organization. An
 * account's organization is its one membership that holds now; a retired
 * account has none, so only a platform administrator reaches it.
 *
 * ## Suspension is the ban
 *
 * Suspend writes the account's ban state (`banned`, `ban_cause`, the caller's
 * words as `ban_reason`, no expiry),
 * the state the platform administrator's ban writes, and key admission refuses
 * every key of a banned owner on its next call. Nothing is revoked, so resume
 * (lifting the ban) lets the same keys work again. The owner cannot resume, so
 * an owner cannot undo an administrator's stop; and an account whose owner has
 * left its organization (`service-account-owner-leaves.ts` suspends it) is not
 * resumed until an administrator names a new owner. An account whose owner the
 * organization's directory deactivated or deleted, or a platform administrator
 * banned, is suspended the same way (the same module, a cause of its own for
 * each); a re-activation or an unban of the owner does not resume it.
 * Resume is the only writer that lifts an account's stop, and no writer
 * gives a stop an expiry or relabels one in force: the `sys_user` row guard
 * refuses every write that tries (`service-account-stop-guard.ts`).
 *
 * ## The owner's account is active
 *
 * An AI service account runs only while its accountable owner's account is
 * active. Resume and set-owner, like register, ask one shared check
 * (`isAccountableOwnerActive`, `service-account-doors.ts`): the owner's row
 * exists and holds no ban in force, whichever door disabled it. Resume refuses
 * an account whose owner is disabled (`409 RESOURCE_CONFLICT`), and set-owner
 * refuses to name a disabled person (`400 VALIDATION_FAILED`, field `ownerId`).
 *
 * The ban state is shared with the platform administrator's `/admin/ban-user`,
 * so this family marks its own with a closed code in `ban_cause` (#42235,
 * labelled in every locale on `sys_user`): a suspension records
 * {@link SERVICE_ACCOUNT_SUSPENDED_CAUSE}, with the caller's own words, when
 * given, in `ban_reason`; the owner's leaving, the directory's deactivation of
 * the owner and an administrator's ban of the owner each record their own
 * cause; and a ban already in force is never rewritten. An administrator of
 * the account's organization lifts only those
 * ({@link isServiceAccountFamilyStop}); any other ban only a platform
 * administrator lifts, as the restore guard keeps a platform administrator's
 * stop of a key. A row suspended before the cause existed carries the English
 * reason the family wrote then ({@link isServiceAccountSuspensionReason}) and
 * is read as this family's still.
 *
 * ## Keys
 *
 * Revoke and restore act on one key of an account and leave the others alone.
 * They follow the restore guard's reasons (`api-key-restore-guard.ts`): a key
 * revoked because a membership ended, or because the organization's directory
 * deactivated its owner, is never restored, a key an administrator
 * stopped, or the development-seed retirement revoked, is restored by a
 * platform administrator only, a platform
 * administrator's revoke of a key that carries no reason records
 * `administrator_suspended`, an existing reason is never overwritten, and a
 * restore clears the reason. These doors write as the system (the account's
 * keys are not the caller's own rows), so they apply those rules themselves.
 *
 * ## Retire
 *
 * One act: the account's memberships end and every key it holds is revoked
 * with `organization_membership_ended`. The row stays, so its id keeps joining
 * every row it wrote; the mint door refuses an account with no membership,
 * and no one restores a key revoked for that reason. It is terminal.
 *
 * Every write is the system's, attributed to the person (the mount opens the
 * attribution seam), so the CRUD audit records who acted.
 */

import { isUserBanInForce, pickSentenceLocale, type AdmittingSessionAsk } from '@objectstack/core';
import type { EndpointResult } from './admin-user-endpoints.js';
import { ADMINISTRATOR_SUSPENDED_REVOKE_REASON } from './api-key-restore-guard.js';
import { authSystemWriteContext } from './auth-actor-attribution.js';
import { DEV_SEED_RETIRED_REVOKE_REASON, FORCED_RESET_REVOKE_REASON } from './forced-reset-revocation.js';
import { MEMBERSHIP_ENDED_REVOKE_REASON } from './membership-ended-session.js';
import { SCIM_DEACTIVATION_REVOKE_REASON } from './scim-deactivation-key-revocation.js';
import {
  SERVICE_ACCOUNT_OWNER_BANNED_CAUSE,
  SERVICE_ACCOUNT_OWNER_BANNED_REASON,
  SERVICE_ACCOUNT_OWNER_DEACTIVATED_CAUSE,
  SERVICE_ACCOUNT_OWNER_DEACTIVATED_REASON,
  SERVICE_ACCOUNT_OWNER_LEFT_CAUSE,
  SERVICE_ACCOUNT_OWNER_LEFT_REASON,
} from './service-account-owner-leaves.js';
import { storedBanCause, type UserBanCause } from './user-ban-write.js';
import { isAgentAccountRow } from './service-account-identity.js';
import { runAsServiceAccountResume } from './service-account-stop-guard.js';
import {
  API_KEY_OBJECT,
  MEMBER_OBJECT,
  USER_OBJECT,
  activeMemberships,
  fail,
  inactiveOwnerMessage,
  isAccountableOwnerActive,
  isOrganizationAdministrator,
  parseJson,
  readRows,
  str,
  validationRefusal,
  type ServiceAccountCaller,
  type ServiceAccountDataEngine,
} from './service-account-doors.js';

/** The engine surface the lifecycle doors use. */
export interface ServiceAccountLifecycleEngine extends ServiceAccountDataEngine {
  update(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
  delete(object: string, options?: unknown): Promise<unknown>;
}

export interface ServiceAccountLifecycleDeps {
  getDataEngine(): ServiceAccountLifecycleEngine | undefined;
  /** Run `work` as one unit of work (the engine's `transaction()`). */
  runAtomically<T>(work: () => Promise<T>): Promise<T>;
  now?(): number;
  /** Does the caller's session still hold in the store? Asked right before a stopped key or account is put back in force. */
  sessionHolds?: AdmittingSessionAsk;
}

/** The ban cause a suspension records (`sys_user.ban_cause`); the caller's words, if any, are its `ban_reason`. */
export const SERVICE_ACCOUNT_SUSPENDED_CAUSE = 'service_account_suspended' satisfies UserBanCause;

/** The causes this family records: a suspension, and the owner's leaving, deactivation or ban. */
export const SERVICE_ACCOUNT_FAMILY_CAUSES: readonly UserBanCause[] = Object.freeze([
  SERVICE_ACCOUNT_SUSPENDED_CAUSE,
  SERVICE_ACCOUNT_OWNER_LEFT_CAUSE,
  SERVICE_ACCOUNT_OWNER_DEACTIVATED_CAUSE,
  SERVICE_ACCOUNT_OWNER_BANNED_CAUSE,
]);

/**
 * The English `ban_reason` a suspension stored before the cause existed: this
 * phrase alone, or followed by `: ` and the caller's own words. Nothing writes
 * it now; a row that carries it is still this family's.
 */
export const SERVICE_ACCOUNT_SUSPENDED_REASON = 'AI service account suspended';

/**
 * Is this ban reason one of the English reasons this family stored before the
 * cause existed (a suspension, the owner's leaving, the directory's
 * deactivation of the owner, or an administrator's ban of the owner)? The
 * legacy half of {@link isServiceAccountFamilyStop}, and what keeps an
 * administrator's typed reason from reading as this family's.
 */
export function isServiceAccountSuspensionReason(reason: unknown): boolean {
  const r = typeof reason === 'string' ? reason : '';
  return r === SERVICE_ACCOUNT_SUSPENDED_REASON
    || r.startsWith(`${SERVICE_ACCOUNT_SUSPENDED_REASON}: `)
    || r === SERVICE_ACCOUNT_OWNER_LEFT_REASON
    || r === SERVICE_ACCOUNT_OWNER_DEACTIVATED_REASON
    || r === SERVICE_ACCOUNT_OWNER_BANNED_REASON;
}

/**
 * Is this row's ban one this family wrote, which an administrator of the
 * account's organization may lift? Judged on the stored cause; a row written
 * before the cause existed carries none, and is judged on its English reason.
 * Any other ban (a platform administrator's, through `/admin/ban-user`) only a
 * platform administrator lifts.
 */
export function isServiceAccountFamilyStop(row: unknown): boolean {
  const cause = storedBanCause(row);
  if (cause !== undefined) return SERVICE_ACCOUNT_FAMILY_CAUSES.includes(cause);
  if (!row || typeof row !== 'object') return false;
  const r = row as Record<string, unknown>;
  return isServiceAccountSuspensionReason(r.ban_reason ?? r.banReason);
}

/** The longest ban reason a suspension records. */
const REASON_MAX_LENGTH = 500;

/** The reasons only a platform administrator restores (restore-guard rule 2). */
const PLATFORM_ADMIN_RESTORE_REASONS: readonly string[] = [
  FORCED_RESET_REVOKE_REASON,
  DEV_SEED_RETIRED_REVOKE_REASON,
  ADMINISTRATOR_SUSPENDED_REVOKE_REASON,
];

type Account = Record<string, unknown> & { id: string };

interface Located {
  engine: ServiceAccountLifecycleEngine;
  account: Account;
  /** The account's organization: its one membership that holds now, or `undefined` when retired. */
  organizationId: string | undefined;
  /** The caller is the owner, and a member of the account's organization. */
  isOwner: boolean;
  /** The caller administers the account's organization, or is a platform administrator. */
  isAdministrator: boolean;
  nowMs: number;
}

const notAnAccount = (id: string): EndpointResult =>
  fail(404, 'RESOURCE_NOT_FOUND', `No AI service account '${id}' exists.`);

/** Read the account and judge who the caller is to it. A person's id is answered as unknown. */
async function locate(
  deps: ServiceAccountLifecycleDeps,
  caller: ServiceAccountCaller,
  accountId: string,
): Promise<Located | EndpointResult> {
  const engine = deps.getDataEngine();
  if (!engine) return fail(503, 'SERVICE_UNAVAILABLE', 'The data service is not available.');
  const nowMs = deps.now?.() ?? Date.now();
  const [account] = await readRows(engine, USER_OBJECT, { id: accountId });
  if (!account || !isAgentAccountRow(account)) return notAnAccount(accountId);
  const [membership] = await activeMemberships(engine, accountId, nowMs);
  const organizationId = str(membership?.organization_id);
  const isOwner = organizationId !== undefined
    && str(account.accountable_user_id) === caller.id
    && (await activeMemberships(engine, caller.id, nowMs, organizationId)).length > 0;
  const isAdministrator = caller.isPlatformAdmin
    || (organizationId !== undefined && (await isOrganizationAdministrator(engine, caller.id, organizationId, nowMs)));
  return { engine, account: account as Account, organizationId, isOwner, isAdministrator, nowMs };
}

const isResult = (v: Located | EndpointResult): v is EndpointResult => 'status' in v && 'body' in v;

const ownerOrAdministrator = (act: string): EndpointResult =>
  fail(
    403,
    'PERMISSION_DENIED',
    `Only the AI service account's accountable owner, an administrator of its organization, or a platform `
      + `administrator can ${act}.`,
  );

const administratorOnly = (act: string): EndpointResult =>
  fail(
    403,
    'PERMISSION_DENIED',
    `Only an administrator of the AI service account's organization, or a platform administrator, can ${act}.`,
  );

const retired = (id: string): EndpointResult =>
  fail(
    409,
    'RESOURCE_CONFLICT',
    `The AI service account '${id}' was retired: it belongs to no organization.`,
  );

/** Read the request's `userId` (or `user_id`). */
async function accountIdOf(request: Request): Promise<{ id: string; body: Record<string, unknown> } | EndpointResult> {
  const read = await parseJson(request);
  if (!read.ok) return fail(400, 'INVALID_REQUEST', read.message);
  const id = str(read.body.userId) ?? str(read.body.user_id);
  if (!id) return fail(400, 'INVALID_REQUEST', 'userId is required: the AI service account to act on.');
  return { id, body: read.body };
}

async function writeUser(engine: ServiceAccountLifecycleEngine, id: string, data: Record<string, unknown>): Promise<void> {
  await engine.update(USER_OBJECT, { id, ...data }, { context: await authSystemWriteContext() });
}

const ok = (data: Record<string, unknown>): EndpointResult => ({ status: 200, body: { success: true, data } });

// ── POST /service-account/suspend ──────────────────────────────────────────

export async function runSuspendServiceAccount(
  deps: ServiceAccountLifecycleDeps,
  caller: ServiceAccountCaller,
  request: Request,
): Promise<EndpointResult> {
  const read = await accountIdOf(request);
  if ('status' in read) return read;
  const words = str(read.body.reason);
  if (words && words.length > REASON_MAX_LENGTH) {
    const message = `The suspension reason is at most ${REASON_MAX_LENGTH} characters.`;
    return {
      status: 400,
      body: { success: false, error: { code: 'VALIDATION_FAILED', message, fields: [{ field: 'reason', code: 'max_length', message }] } },
    };
  }
  const found = await locate(deps, caller, read.id);
  if (isResult(found)) return found;
  if (!found.isOwner && !found.isAdministrator) return ownerOrAdministrator('suspend it');

  // A ban already in force stays exactly as it is: its reason is never
  // relabelled, so a platform administrator's stop never reads as this
  // family's (which an organization administrator could then lift).
  if (isUserBanInForce(found.account as never, found.nowMs)) {
    return ok({
      userId: read.id,
      suspended: true,
      reason: found.account.ban_reason ?? null,
      cause: storedBanCause(found.account) ?? null,
    });
  }
  // The cause marks the stop as this family's; the caller's words, when given,
  // are the reason, and no words store no reason (#42235).
  const reason = words ?? null;
  await writeUser(found.engine, read.id, {
    banned: true,
    ban_reason: reason,
    ban_cause: SERVICE_ACCOUNT_SUSPENDED_CAUSE,
    ban_expires: null,
  });
  return ok({ userId: read.id, suspended: true, reason, cause: SERVICE_ACCOUNT_SUSPENDED_CAUSE });
}

// ── POST /service-account/resume ───────────────────────────────────────────

/** The resume refusals whose sentence the person who asked reads. */
type ResumeRefusal = 'retired' | 'no_owner' | 'owner_disabled' | 'platform_stop';

/**
 * The resume door's refusals in the person's words, one table per language on
 * the platform locale table, carried as the refusal's `userMessage`
 * (`ApiErrorSchema.userMessage`): the Console shows it in place of `message`,
 * which keeps the door's English for logs and developers. A sentence names no
 * account id and no route: the person is looking at the account's record.
 */
const RESUME_REFUSAL_COPY = {
  en: {
    retired: 'This AI service account was retired and belongs to no organization, so it cannot be resumed.',
    no_owner: 'This AI service account has no accountable owner in its organization. Name a new accountable owner before resuming it.',
    owner_disabled: 'The accountable owner of this AI service account is disabled. Name a new accountable owner, or have the owner\'s account re-activated, before resuming it.',
    platform_stop: 'A platform administrator stopped this AI service account, so only a platform administrator can resume it.',
  },
  'zh-Hans': {
    retired: '该 AI 服务账号已退役，不再属于任何组织，因此无法恢复。',
    no_owner: '该 AI 服务账号在其所属组织中没有责任人。请先指定新的责任人，再恢复它。',
    owner_disabled: '该 AI 服务账号的责任人账号已被停用。请先指定新的责任人，或让责任人的账号重新启用，再恢复它。',
    platform_stop: '该 AI 服务账号是由平台管理员停用的，只有平台管理员才能恢复它。',
  },
  'zh-Hant': {
    retired: '此 AI 服務帳號已退役，不再屬於任何組織，因此無法恢復。',
    no_owner: '此 AI 服務帳號在其所屬組織中沒有負責人。請先指定新的負責人，再恢復它。',
    owner_disabled: '此 AI 服務帳號的負責人帳號已被停用。請先指定新的負責人，或讓負責人的帳號重新啟用，再恢復它。',
    platform_stop: '此 AI 服務帳號是由平台管理員停用的，只有平台管理員才能恢復它。',
  },
  es: {
    retired: 'Esta cuenta de servicio de IA se retiró y no pertenece a ninguna organización, por lo que no se puede reanudar.',
    no_owner: 'Esta cuenta de servicio de IA no tiene un responsable en su organización. Designa un nuevo responsable antes de reanudarla.',
    owner_disabled: 'El responsable de esta cuenta de servicio de IA está deshabilitado. Designa un nuevo responsable, o haz que se reactive la cuenta del responsable, antes de reanudarla.',
    platform_stop: 'Un administrador de la plataforma detuvo esta cuenta de servicio de IA, así que solo un administrador de la plataforma puede reanudarla.',
  },
  ar: {
    retired: 'تم سحب حساب خدمة الذكاء الاصطناعي هذا نهائيًا ولم يعد ينتمي إلى أي مؤسسة، لذا لا يمكن استئنافه.',
    no_owner: 'لا يوجد مسؤول عن حساب خدمة الذكاء الاصطناعي هذا في مؤسسته. عيّن مسؤولًا جديدًا قبل استئنافه.',
    owner_disabled: 'حساب المسؤول عن حساب خدمة الذكاء الاصطناعي هذا معطّل. عيّن مسؤولًا جديدًا، أو اطلب إعادة تفعيل حساب المسؤول، قبل استئنافه.',
    platform_stop: 'أوقف مسؤول المنصة حساب خدمة الذكاء الاصطناعي هذا، لذا لا يستطيع استئنافه إلا مسؤول المنصة.',
  },
  fr: {
    retired: 'Ce compte de service IA a été retiré et n’appartient à aucune organisation : il ne peut pas être réactivé.',
    no_owner: 'Ce compte de service IA n’a aucun responsable dans son organisation. Désignez un nouveau responsable avant de le réactiver.',
    owner_disabled: 'Le responsable de ce compte de service IA est désactivé. Désignez un nouveau responsable, ou faites réactiver le compte du responsable, avant de réactiver ce compte.',
    platform_stop: 'Un administrateur de la plateforme a arrêté ce compte de service IA : seul un administrateur de la plateforme peut le réactiver.',
  },
  'pt-BR': {
    retired: 'Esta conta de serviço de IA foi aposentada e não pertence a nenhuma organização, por isso não pode ser retomada.',
    no_owner: 'Esta conta de serviço de IA não tem um responsável na sua organização. Defina um novo responsável antes de retomá-la.',
    owner_disabled: 'O responsável por esta conta de serviço de IA está desativado. Defina um novo responsável, ou peça a reativação da conta do responsável, antes de retomá-la.',
    platform_stop: 'Um administrador da plataforma interrompeu esta conta de serviço de IA, então só um administrador da plataforma pode retomá-la.',
  },
  ru: {
    retired: 'Эта сервисная учётная запись ИИ выведена из эксплуатации и не принадлежит ни одной организации, поэтому её нельзя возобновить.',
    no_owner: 'У этой сервисной учётной записи ИИ нет ответственного лица в её организации. Назначьте новое ответственное лицо, прежде чем возобновлять её.',
    owner_disabled: 'Учётная запись ответственного лица этой сервисной учётной записи ИИ отключена. Назначьте новое ответственное лицо или попросите снова активировать его учётную запись, прежде чем возобновлять её.',
    platform_stop: 'Эту сервисную учётную запись ИИ остановил администратор платформы, поэтому возобновить её может только администратор платформы.',
  },
  de: {
    retired: 'Dieses KI-Dienstkonto wurde stillgelegt und gehört keiner Organisation mehr an. Es kann nicht wieder aktiviert werden.',
    no_owner: 'Dieses KI-Dienstkonto hat in seiner Organisation keine verantwortliche Person. Benennen Sie eine neue verantwortliche Person, bevor Sie es wieder aktivieren.',
    owner_disabled: 'Das Konto der verantwortlichen Person dieses KI-Dienstkontos ist deaktiviert. Benennen Sie eine neue verantwortliche Person oder lassen Sie deren Konto wieder aktivieren, bevor Sie dieses Konto wieder aktivieren.',
    platform_stop: 'Ein Plattformadministrator hat dieses KI-Dienstkonto gestoppt, daher kann nur ein Plattformadministrator es wieder aktivieren.',
  },
  ja: {
    retired: 'この AI サービスアカウントは廃止済みで、どの組織にも属していないため、再開できません。',
    no_owner: 'この AI サービスアカウントには、所属組織内に責任者がいません。再開する前に新しい責任者を指定してください。',
    owner_disabled: 'この AI サービスアカウントの責任者のアカウントは無効になっています。再開する前に、新しい責任者を指定するか、責任者のアカウントを再度有効にしてください。',
    platform_stop: 'この AI サービスアカウントはプラットフォーム管理者が停止したため、再開できるのはプラットフォーム管理者だけです。',
  },
  ko: {
    retired: '이 AI 서비스 계정은 폐기되어 어떤 조직에도 속하지 않으므로 재개할 수 없습니다.',
    no_owner: '이 AI 서비스 계정에는 소속 조직 내 책임자가 없습니다. 재개하기 전에 새 책임자를 지정하세요.',
    owner_disabled: '이 AI 서비스 계정의 책임자 계정이 비활성화되었습니다. 재개하기 전에 새 책임자를 지정하거나 책임자의 계정을 다시 활성화하세요.',
    platform_stop: '이 AI 서비스 계정은 플랫폼 관리자가 중지했으므로 플랫폼 관리자만 재개할 수 있습니다.',
  },
} as const satisfies Record<string, Record<ResumeRefusal, string>>;

/** The languages these doors word a refusal in; every table holds each of them. */
type RefusalLocale = keyof typeof RESUME_REFUSAL_COPY;

const REFUSAL_LOCALES = Object.keys(RESUME_REFUSAL_COPY) as RefusalLocale[];

/**
 * The language ladder a request names: its `Accept-Language` tags in the
 * order sent (the Console sends its in-app language alone), quality weights
 * dropped. The workspace default (the ladder's second rung) is not read at
 * these doors, so a request naming no language here is answered in English.
 */
function requestLocales(request: Request): string[] {
  const header = request.headers.get('accept-language') ?? '';
  return header.split(',').map((part) => part.split(';')[0]!.trim()).filter((tag) => tag.length > 0 && tag !== '*');
}

/** `refusal`, carrying its `userMessage` from a door's `copy` in the request's language. */
function refusalInWords<Which extends string>(
  request: Request,
  refusal: EndpointResult,
  copy: Record<RefusalLocale, Record<Which, string>>,
  which: Which,
): EndpointResult {
  const locale = pickSentenceLocale(requestLocales(request), REFUSAL_LOCALES);
  const error = { ...refusal.body.error!, userMessage: copy[locale][which] };
  return { status: refusal.status, body: { ...refusal.body, error } };
}

const resumeRefusal = (request: Request, refusal: EndpointResult, which: ResumeRefusal): EndpointResult =>
  refusalInWords(request, refusal, RESUME_REFUSAL_COPY, which);

export async function runResumeServiceAccount(
  deps: ServiceAccountLifecycleDeps,
  caller: ServiceAccountCaller,
  request: Request,
): Promise<EndpointResult> {
  const read = await accountIdOf(request);
  if ('status' in read) return read;
  const found = await locate(deps, caller, read.id);
  if (isResult(found)) return found;
  if (!found.isAdministrator) return administratorOnly('resume it');
  if (!found.organizationId) return resumeRefusal(request, retired(read.id), 'retired');

  // Only this family's suspension is an organization administrator's to
  // lift. A ban written any other way (a platform administrator's) is lifted
  // by a platform administrator only, as the restore guard keeps a platform
  // administrator's stop of a key.
  if (
    isUserBanInForce(found.account as never, found.nowMs)
    && !isServiceAccountFamilyStop(found.account)
    && !caller.isPlatformAdmin
  ) {
    return resumeRefusal(request, fail(
      403,
      'PERMISSION_DENIED',
      `The AI service account '${read.id}' was stopped by a platform administrator, so only a platform `
        + 'administrator can resume it.',
    ), 'platform_stop');
  }

  // No agent is left running with nobody accountable: an owner who has left
  // the organization is replaced first.
  const ownerId = str(found.account.accountable_user_id);
  if (!ownerId || (await activeMemberships(found.engine, ownerId, found.nowMs, found.organizationId)).length === 0) {
    return resumeRefusal(request, fail(
      409,
      'RESOURCE_CONFLICT',
      `The AI service account '${read.id}' has no accountable owner in its organization. Name a new owner `
        + '(set-owner) before resuming it.',
    ), 'no_owner');
  }
  // ...and an owner whose account is disabled, by any door (an
  // administrator's ban, the directory's deactivation), is not accountable
  // either: the one check register and set-owner ask too.
  if (!(await isAccountableOwnerActive(found.engine, ownerId, found.nowMs))) {
    return resumeRefusal(request, fail(
      409,
      'RESOURCE_CONFLICT',
      `The accountable owner of the AI service account '${read.id}' is disabled: banned by an administrator, or `
        + 'deactivated by the organization\'s directory. Name a new owner (set-owner), or have the owner\'s account '
        + 're-activated, before resuming it.',
    ), 'owner_disabled');
  }

  // The one lift of an AI service account's stop the row guard admits
  // (`service-account-stop-guard.ts`): every other writer is refused.
  await deps.sessionHolds?.();
  await runAsServiceAccountResume(read.id, () =>
    writeUser(found.engine, read.id, { banned: false, ban_reason: null, ban_cause: null, ban_expires: null }));
  return ok({ userId: read.id, suspended: false });
}

// ── POST /service-account/set-owner ────────────────────────────────────────

/** The set-owner refusals whose sentence the person who asked reads. */
type SetOwnerRefusal = 'not_a_member' | 'owner_disabled' | 'retired' | 'not_administrator';

/** The set-owner door's refusals in the person's words, as {@link RESUME_REFUSAL_COPY} holds the resume door's. */
const SET_OWNER_REFUSAL_COPY = {
  en: {
    not_a_member: 'The person you named is not a member of this AI service account\'s organization. Name a new accountable owner who is.',
    owner_disabled: 'The account of the person you named is disabled. Name a new accountable owner whose account is active.',
    retired: 'This AI service account was retired and belongs to no organization, so its accountable owner cannot be set.',
    not_administrator: 'Only an administrator of this AI service account\'s organization, or a platform administrator, can set its accountable owner.',
  },
  'zh-Hans': {
    not_a_member: '您指定的人不是该 AI 服务账号所属组织的成员。请指定该组织的成员作为新的责任人。',
    owner_disabled: '您指定的人的账号已被停用。请指定账号有效的人作为新的责任人。',
    retired: '该 AI 服务账号已退役，不再属于任何组织，因此无法设置责任人。',
    not_administrator: '只有该 AI 服务账号所属组织的管理员或平台管理员才能设置它的责任人。',
  },
  'zh-Hant': {
    not_a_member: '您指定的人不是此 AI 服務帳號所屬組織的成員。請指定該組織的成員作為新的負責人。',
    owner_disabled: '您指定的人的帳號已被停用。請指定帳號有效的人作為新的負責人。',
    retired: '此 AI 服務帳號已退役，不再屬於任何組織，因此無法設定負責人。',
    not_administrator: '只有此 AI 服務帳號所屬組織的管理員或平台管理員才能設定它的負責人。',
  },
  es: {
    not_a_member: 'La persona que indicaste no es miembro de la organización de esta cuenta de servicio de IA. Designa como nuevo responsable a alguien que lo sea.',
    owner_disabled: 'La cuenta de la persona que indicaste está deshabilitada. Designa como nuevo responsable a alguien cuya cuenta esté activa.',
    retired: 'Esta cuenta de servicio de IA se retiró y no pertenece a ninguna organización, por lo que no se puede establecer su responsable.',
    not_administrator: 'Solo un administrador de la organización de esta cuenta de servicio de IA o un administrador de la plataforma puede establecer su responsable.',
  },
  ar: {
    not_a_member: 'الشخص الذي اخترته ليس عضوًا في مؤسسة حساب خدمة الذكاء الاصطناعي هذا. عيّن مسؤولًا جديدًا عن الحساب من أعضاء المؤسسة.',
    owner_disabled: 'حساب الشخص الذي اخترته معطّل. عيّن مسؤولًا جديدًا عن الحساب يكون حسابه نشطًا.',
    retired: 'تم سحب حساب خدمة الذكاء الاصطناعي هذا نهائيًا ولم يعد ينتمي إلى أي مؤسسة، لذا لا يمكن تعيين المسؤول عنه.',
    not_administrator: 'لا يستطيع تعيين المسؤول عن حساب خدمة الذكاء الاصطناعي هذا إلا مسؤول إدارة مؤسسته أو مسؤول المنصة.',
  },
  fr: {
    not_a_member: 'La personne indiquée n’est pas membre de l’organisation de ce compte de service IA. Désignez comme nouveau responsable une personne qui en est membre.',
    owner_disabled: 'Le compte de la personne indiquée est désactivé. Désignez comme nouveau responsable une personne dont le compte est actif.',
    retired: 'Ce compte de service IA a été retiré et n’appartient à aucune organisation : son responsable ne peut pas être défini.',
    not_administrator: 'Seul un administrateur de l’organisation de ce compte de service IA ou un administrateur de la plateforme peut définir son responsable.',
  },
  'pt-BR': {
    not_a_member: 'A pessoa indicada não é membro da organização desta conta de serviço de IA. Defina como novo responsável alguém que seja membro.',
    owner_disabled: 'A conta da pessoa indicada está desativada. Defina como novo responsável alguém cuja conta esteja ativa.',
    retired: 'Esta conta de serviço de IA foi aposentada e não pertence a nenhuma organização, por isso não é possível definir o responsável por ela.',
    not_administrator: 'Só um administrador da organização desta conta de serviço de IA ou um administrador da plataforma pode definir o responsável por ela.',
  },
  ru: {
    not_a_member: 'Указанный человек не является участником организации этой сервисной учётной записи ИИ. Назначьте новым ответственным лицом участника этой организации.',
    owner_disabled: 'Учётная запись указанного человека отключена. Назначьте новым ответственным лицом человека с активной учётной записью.',
    retired: 'Эта сервисная учётная запись ИИ выведена из эксплуатации и не принадлежит ни одной организации, поэтому назначить ей ответственное лицо нельзя.',
    not_administrator: 'Назначить ответственное лицо этой сервисной учётной записи ИИ может только администратор её организации или администратор платформы.',
  },
  de: {
    not_a_member: 'Die angegebene Person ist kein Mitglied der Organisation dieses KI-Dienstkontos. Benennen Sie als neue verantwortliche Person ein Mitglied dieser Organisation.',
    owner_disabled: 'Das Konto der angegebenen Person ist deaktiviert. Benennen Sie eine neue verantwortliche Person, deren Konto aktiv ist.',
    retired: 'Dieses KI-Dienstkonto wurde stillgelegt und gehört keiner Organisation mehr an. Seine verantwortliche Person kann nicht festgelegt werden.',
    not_administrator: 'Nur ein Administrator der Organisation dieses KI-Dienstkontos oder ein Plattformadministrator kann dessen verantwortliche Person festlegen.',
  },
  ja: {
    not_a_member: '指定した人は、この AI サービスアカウントが所属する組織のメンバーではありません。新しい責任者には、その組織のメンバーを指定してください。',
    owner_disabled: '指定した人のアカウントは無効になっています。新しい責任者には、アカウントが有効な人を指定してください。',
    retired: 'この AI サービスアカウントは廃止済みで、どの組織にも属していないため、責任者を設定できません。',
    not_administrator: 'この AI サービスアカウントの責任者を設定できるのは、所属組織の管理者またはプラットフォーム管理者だけです。',
  },
  ko: {
    not_a_member: '지정한 사람은 이 AI 서비스 계정이 속한 조직의 구성원이 아닙니다. 해당 조직의 구성원을 새 책임자로 지정하세요.',
    owner_disabled: '지정한 사람의 계정이 비활성화되었습니다. 계정이 활성 상태인 사람을 새 책임자로 지정하세요.',
    retired: '이 AI 서비스 계정은 폐기되어 어떤 조직에도 속하지 않으므로 책임자를 지정할 수 없습니다.',
    not_administrator: '이 AI 서비스 계정이 속한 조직의 관리자 또는 플랫폼 관리자만 책임자를 지정할 수 있습니다.',
  },
} as const satisfies Record<RefusalLocale, Record<SetOwnerRefusal, string>>;

const setOwnerRefusal = (request: Request, refusal: EndpointResult, which: SetOwnerRefusal): EndpointResult =>
  refusalInWords(request, refusal, SET_OWNER_REFUSAL_COPY, which);

export async function runSetServiceAccountOwner(
  deps: ServiceAccountLifecycleDeps,
  caller: ServiceAccountCaller,
  request: Request,
): Promise<EndpointResult> {
  const read = await accountIdOf(request);
  if ('status' in read) return read;
  const ownerId = str(read.body.ownerId) ?? str(read.body.owner_id);
  if (!ownerId) {
    const message = 'Name the person accountable for the AI service account (ownerId).';
    return {
      status: 400,
      body: { success: false, error: { code: 'VALIDATION_FAILED', message, fields: [{ field: 'ownerId', code: 'required', message }] } },
    };
  }
  const found = await locate(deps, caller, read.id);
  if (isResult(found)) return found;
  if (!found.isAdministrator) return setOwnerRefusal(request, administratorOnly('change its owner'), 'not_administrator');
  if (!found.organizationId) return setOwnerRefusal(request, retired(read.id), 'retired');

  if ((await activeMemberships(found.engine, ownerId, found.nowMs, found.organizationId)).length === 0) {
    const message = `The accountable owner '${ownerId}' is not a member of the AI service account's organization. `
      + 'Name a person who is.';
    return setOwnerRefusal(request, {
      status: 400,
      body: { success: false, error: { code: 'VALIDATION_FAILED', message, fields: [{ field: 'ownerId', code: 'invalid_value', message }] } },
    }, 'not_a_member');
  }
  if (!(await isAccountableOwnerActive(found.engine, ownerId, found.nowMs))) {
    const message = inactiveOwnerMessage(ownerId);
    return setOwnerRefusal(request, {
      status: 400,
      body: { success: false, error: { code: 'VALIDATION_FAILED', message, fields: [{ field: 'ownerId', code: 'invalid_value', message }] } },
    }, 'owner_disabled');
  }

  try {
    // The row rules judge the owner: it exists, is a person, and is not the account.
    await writeUser(found.engine, read.id, { accountable_user_id: ownerId });
  } catch (error) {
    const refused = validationRefusal(error);
    if (refused) return refused;
    throw error;
  }
  return ok({ userId: read.id, ownerId });
}

// ── POST /service-account/retire ───────────────────────────────────────────

export async function runRetireServiceAccount(
  deps: ServiceAccountLifecycleDeps,
  caller: ServiceAccountCaller,
  request: Request,
): Promise<EndpointResult> {
  const read = await accountIdOf(request);
  if ('status' in read) return read;
  const found = await locate(deps, caller, read.id);
  if (isResult(found)) return found;
  if (!found.isAdministrator) return administratorOnly('retire it');
  if (!found.organizationId) return retired(read.id);

  const engine: ServiceAccountLifecycleEngine = found.engine;
  const context = await authSystemWriteContext();
  const keysRevoked = await deps.runAtomically(async () => {
    await engine.delete(MEMBER_OBJECT, { where: { user_id: read.id }, multi: true, context });
    // The keys are read inside the unit of work, after the membership ends:
    // the mint door refuses an account with no membership, so every key that
    // exists at commit is one read here. Every key, revoked or not: a key an
    // owner revoked must not be restorable either, so each one carries the
    // terminal reason (a stored reason is overwritten, which only makes a
    // restore stricter).
    const keys = await readRows(engine, API_KEY_OBJECT, { user_id: read.id }, ['id']);
    for (const key of keys) {
      const id = str(key.id);
      if (!id) continue;
      await engine.update(
        API_KEY_OBJECT,
        { id, revoked: true, revoked_reason: MEMBERSHIP_ENDED_REVOKE_REASON },
        { context },
      );
    }
    return keys.length;
  });
  return ok({ userId: read.id, retired: true, keysRevoked });
}

// ── POST /service-account/revoke-key and restore-key ───────────────────────

interface LocatedKey extends Located {
  key: Record<string, unknown> & { id: string };
}

/** Read the key, then its account; a key that is not an account's is answered as unknown. */
async function locateKey(
  deps: ServiceAccountLifecycleDeps,
  caller: ServiceAccountCaller,
  request: Request,
): Promise<LocatedKey | EndpointResult> {
  const read = await parseJson(request);
  if (!read.ok) return fail(400, 'INVALID_REQUEST', read.message);
  const keyId = str(read.body.keyId) ?? str(read.body.key_id) ?? str(read.body.id);
  if (!keyId) return fail(400, 'INVALID_REQUEST', 'keyId is required: the AI service account\'s key to act on.');
  const engine = deps.getDataEngine();
  if (!engine) return fail(503, 'SERVICE_UNAVAILABLE', 'The data service is not available.');
  const unknownKey = fail(404, 'RESOURCE_NOT_FOUND', `No AI service account key '${keyId}' exists.`);
  // Never the hash: only the columns these rules read.
  const [key] = await readRows(engine, API_KEY_OBJECT, { id: keyId }, ['id', 'user_id', 'revoked', 'revoked_reason']);
  const accountId = str(key?.user_id);
  if (!key || !accountId) return unknownKey;
  const found = await locate(deps, caller, accountId);
  if (isResult(found)) return found.status === 404 ? unknownKey : found;
  return { ...found, key: key as LocatedKey['key'] };
}

export async function runRevokeServiceAccountKey(
  deps: ServiceAccountLifecycleDeps,
  caller: ServiceAccountCaller,
  request: Request,
): Promise<EndpointResult> {
  const found = await locateKey(deps, caller, request);
  if (isResult(found)) return found;
  if (!found.isOwner && !found.isAdministrator) return ownerOrAdministrator('revoke its key');

  const data: Record<string, unknown> = { id: found.key.id, revoked: true };
  // Restore-guard rule 4: a platform administrator's revoke of a key that
  // carries no reason records one only a platform administrator lifts; a
  // reason already on the key is never overwritten.
  const storedReason = str(found.key.revoked_reason);
  if (!storedReason && caller.isPlatformAdmin) data.revoked_reason = ADMINISTRATOR_SUSPENDED_REVOKE_REASON;
  const engine: ServiceAccountLifecycleEngine = found.engine;
  await engine.update(API_KEY_OBJECT, data, { context: await authSystemWriteContext() });
  return ok({ id: found.key.id, revoked: true });
}

export async function runRestoreServiceAccountKey(
  deps: ServiceAccountLifecycleDeps,
  caller: ServiceAccountCaller,
  request: Request,
): Promise<EndpointResult> {
  const found = await locateKey(deps, caller, request);
  if (isResult(found)) return found;
  if (!found.isOwner && !found.isAdministrator) return ownerOrAdministrator('restore its key');

  const storedReason = str(found.key.revoked_reason);
  // Restore-guard rule 1: no one restores a key whose membership ended, or
  // one the organization's directory deactivation revoked.
  if (storedReason === MEMBERSHIP_ENDED_REVOKE_REASON || storedReason === SCIM_DEACTIVATION_REVOKE_REASON) {
    const because = storedReason === SCIM_DEACTIVATION_REVOKE_REASON
      ? 'the organization\'s directory deactivated the AI service account'
      : 'the AI service account\'s organization membership ended';
    return fail(
      403,
      'PERMISSION_DENIED',
      `This key was revoked because ${because}, so it cannot be restored. Create a new key instead.`,
    );
  }
  // Restore-guard rule 2: an administrator's stop, or the development-seed
  // retirement, is lifted by a platform administrator only.
  if (storedReason && PLATFORM_ADMIN_RESTORE_REASONS.includes(storedReason) && !caller.isPlatformAdmin) {
    const by = storedReason === DEV_SEED_RETIRED_REVOKE_REASON
      ? 'when the server retired a development seed credential'
      : 'by an administrator';
    return fail(
      403,
      'PERMISSION_DENIED',
      `This key was revoked ${by} (${storedReason}), so only a platform administrator can restore it. `
        + 'Ask one, or create a new key.',
    );
  }
  if (found.key.revoked !== true && !storedReason) return ok({ id: found.key.id, revoked: false });

  const engine: ServiceAccountLifecycleEngine = found.engine;
  await deps.sessionHolds?.();
  await engine.update(
    API_KEY_OBJECT,
    { id: found.key.id, revoked: false, revoked_reason: null },
    { context: await authSystemWriteContext() },
  );
  return ok({ id: found.key.id, revoked: false });
}
