// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A permission set granted to a person directly must say when it ends and why
 * (`400 VALIDATION_FAILED`: `required` at `valid_until` or `reason`), and must
 * not have ended already (`invalid_value` at `valid_until`).
 *
 * A direct `sys_user_permission_set` row is an exception to what the person's
 * positions give them. Setup's dialog has always asked for its end date and
 * its reason; this holds every other door of the table to the same two.
 *
 * [ADR-0091 D1/D2] A grant is inactive at and after its `valid_until`, so one
 * written with a passed end date confers nothing, ever. Stored with a 201, it
 * told the administrator that a person had been given access they never got.
 *
 * ## What is judged
 *
 * Every write by a non-system writer, through every door that reaches the
 * engine (the data door, `POST /batch`, an MCP tool, a flow run as its user):
 *
 * - an INSERT, every row of it: both terms stated, the end still ahead;
 * - an UPDATE that points a stored grant at another user or another permission
 *   set. That is a new grant in an old row, so the row it leaves is judged as
 *   an insert;
 * - an UPDATE that clears an end date or a reason the row has.
 *
 * "Passed" is core's `isGrantExpired`, the predicate the resolver's window is
 * read by, asked of the instant the row will be stored with, so the door and
 * the resolver never disagree.
 *
 * ## What is not
 *
 * - An UPDATE that sets `valid_until` to now or earlier. That is how Setup ends
 *   a grant and keeps its row as history.
 * - A stored row that has no end date or no reason. It keeps taking unrelated
 *   edits, and the edit that fills one of them in need not fill the other.
 * - An `isSystem` write: seed replay and the platform's reconcilers store the
 *   window they were given, open-ended included (ADR-0091 D1).
 * - The set a new account starts with. Create User and Add SSO users write it
 *   under the administrator's own context, marked for that one user
 *   (`isAccountCreationGrantFor`, `@objectstack/core`). The mark excuses the
 *   missing terms only.
 * - A value the engine answers itself: one that is no datetime
 *   (`invalid_date`), and a window that ends at or before its own `valid_from`
 *   (the object's `validity_window_order` rule).
 * - An INSERT that names no user or no permission set: the engine refuses it
 *   for that (`required`).
 *
 * ## What is recorded
 *
 * The mark lives on the write's context and is gone once the row is stored, so
 * the hook writes it down: `granted_at_account_creation` is `true` on a grant
 * the mark excuses. Setup reads it to tell a grant that is open-ended by design
 * from an old one that still needs an end date. On any other non-system insert a
 * value the caller sent is taken off the row: the engine's create-side
 * `readonly` strip does not judge `sys_` objects. A grant re-pointed at another
 * user or set is a new grant, so it loses the record. A host whose own
 * definition of the table does not declare the column has its rows left alone.
 *
 * Engine hooks, not a middleware, so they run after the guards that refuse on
 * authority. Their place among the grant's other value refusals is at
 * `HOOK_PRIORITY`.
 */

import {
  isAccountCreationGrantFor,
  isGrantExpired,
  isUninterpretableTemporalComparand,
  resolveLocale,
  temporalStorageForm,
} from '@objectstack/core';
import type { FieldErrorCode } from '@objectstack/spec/api';
import { isPlainRecord } from '@objectstack/spec/data';
import { validationFailure } from '@objectstack/types';
import { GRANT_OBJECT, GRANT_SET_NAME_FIELD } from './grant-permission-set-name.js';

const END_FIELD = 'valid_until';
const START_FIELD = 'valid_from';
const REASON_FIELD = 'reason';
const HOLDER_FIELD = 'user_id';
/** The stored record of the account-creation mark (module doc, "What is recorded"). */
const ACCOUNT_CREATION_FIELD = 'granted_at_account_creation';

/** The `packageId` the hooks register under, so a re-run of `start()` replaces it. */
export const GRANT_EXCEPTION_TERMS_HOOK_PACKAGE = 'plugin-security:grant-exception-terms';

/**
 * After the refusals about the SET the grant names (30, 35), and before the one
 * that reads its HOLDER (`grant-holder-membership-refusal.ts`, 40). That order
 * is load-bearing: a holder that does not exist is refused only after every
 * hook, so a refusal here that ran after 40 would tell a caller whether a user
 * it cannot read exists.
 */
const HOOK_PRIORITY = 38;

/** The passed-end refusal, per platform locale; English is the fallback. It names the field as Setup labels it. */
export const GRANT_END_PASSED_COPY = {
  en: 'Valid Until has already passed, so this assignment would give no access. Choose a later date and time.',
  'zh-CN': '失效时间已过，此分配不会授予任何权限。请选择一个更晚的时间。',
  'zh-Hant': '失效時間已過，此指派不會授予任何權限。請選擇一個更晚的時間。',
  'ja-JP': '有効終了の日時をすでに過ぎているため、この割り当てではアクセス権が付与されません。より後の日時を選択してください。',
  'es-ES': 'La fecha de «Válido hasta» ya ha pasado, así que esta asignación no daría ningún acceso. Elige una fecha y hora posteriores.',
  fr: 'La date « Valide jusqu’au » est déjà passée : cette attribution ne donnerait aucun accès. Choisissez une date et une heure ultérieures.',
  'pt-BR': 'A data de “Válido até” já passou, então esta atribuição não daria nenhum acesso. Escolha uma data e hora posteriores.',
  de: '„Gültig bis“ liegt bereits in der Vergangenheit, daher würde diese Zuweisung keinen Zugriff gewähren. Wählen Sie einen späteren Zeitpunkt.',
  ru: 'Дата «Действует до» уже прошла, поэтому это назначение не даст никакого доступа. Выберите более поздние дату и время.',
  ko: '유효 종료 시각이 이미 지났으므로 이 할당은 어떤 접근 권한도 부여하지 않습니다. 더 늦은 날짜와 시간을 선택하세요.',
  ar: 'لقد مضى تاريخ «صالح حتى» بالفعل، لذا لن يمنح هذا التعيين أي وصول. اختر تاريخًا ووقتًا لاحقين.',
} as const;

type GrantTermsCopy = Record<keyof typeof GRANT_END_PASSED_COPY, string>;

/** The missing-end refusal, by the same rule. */
export const GRANT_END_REQUIRED_COPY: GrantTermsCopy = {
  en: 'Valid Until is required: a permission set given to a person directly must have an end date.',
  'zh-CN': '请填写失效时间：直接授予个人的权限集必须有结束日期。',
  'zh-Hant': '請填寫失效時間：直接授予個人的權限集必須有結束日期。',
  'ja-JP': '有効終了を入力してください。ユーザーに直接割り当てる権限セットには終了日が必要です。',
  'es-ES': 'Indica «Válido hasta»: un conjunto de permisos concedido directamente a una persona debe tener fecha de fin.',
  fr: 'Renseignez « Valide jusqu’au » : un ensemble d’autorisations attribué directement à une personne doit avoir une date de fin.',
  'pt-BR': 'Preencha “Válido até”: um conjunto de permissões concedido diretamente a uma pessoa precisa ter data de término.',
  de: 'Geben Sie „Gültig bis“ an: Ein Berechtigungssatz, der einer Person direkt zugewiesen wird, braucht ein Enddatum.',
  ru: 'Укажите «Действует до»: у набора разрешений, назначенного человеку напрямую, должна быть дата окончания.',
  ko: '유효 종료를 입력하세요. 사용자에게 직접 부여하는 권한 세트에는 종료일이 있어야 합니다.',
  ar: 'أدخل «صالح حتى»: يجب أن يكون لمجموعة الأذونات الممنوحة لشخص مباشرةً تاريخ انتهاء.',
};

/** The missing-reason refusal, by the same rule. */
export const GRANT_REASON_REQUIRED_COPY: GrantTermsCopy = {
  en: 'Reason is required: say why this person is given the permission set directly.',
  'zh-CN': '请填写原因：说明为什么要把此权限集直接授予这个人。',
  'zh-Hant': '請填寫原因：說明為什麼要把此權限集直接授予這個人。',
  'ja-JP': '理由を入力してください。このユーザーに権限セットを直接割り当てる理由を記載します。',
  'es-ES': 'Indica el «Motivo»: explica por qué se concede el conjunto de permisos directamente a esta persona.',
  fr: 'Renseignez le « Motif » : indiquez pourquoi l’ensemble d’autorisations est attribué directement à cette personne.',
  'pt-BR': 'Preencha o “Motivo”: explique por que o conjunto de permissões é concedido diretamente a esta pessoa.',
  de: 'Geben Sie einen „Grund“ an: Warum wird der Berechtigungssatz dieser Person direkt zugewiesen?',
  ru: 'Укажите «Причину»: объясните, почему набор разрешений назначается этому человеку напрямую.',
  ko: '사유를 입력하세요. 이 사용자에게 권한 세트를 직접 부여하는 이유를 적으세요.',
  ar: 'أدخل «السبب»: وضّح لماذا تُمنح مجموعة الأذونات لهذا الشخص مباشرةً.',
};

const COPY_LOCALES = Object.keys(GRANT_END_PASSED_COPY);

/** One sentence in the writer's language, else English. */
function sentence(copy: GrantTermsCopy, locale: unknown): string {
  const picked = typeof locale === 'string' && locale ? resolveLocale(locale, COPY_LOCALES) : undefined;
  return copy[(picked ?? 'en') as keyof GrantTermsCopy];
}

/** The passed-end sentence in the writer's language, else English. */
export function grantEndPassedMessage(locale?: unknown): string {
  return sentence(GRANT_END_PASSED_COPY, locale);
}

/**
 * The instant a written datetime will be STORED as, or `undefined` for a value
 * the engine refuses or reads as absent. Read through the drivers' own storage
 * rule: a datetime with no zone is stored as UTC, where `Date.parse` alone
 * would read it in the server process's zone and judge another instant.
 */
function storedInstant(value: unknown): number | undefined {
  if (!(value instanceof Date) && (typeof value !== 'string' || value.trim() === '')) return undefined;
  if (isUninterpretableTemporalComparand('datetime', value)) return undefined;
  const stored = temporalStorageForm(value, 'datetime');
  const at = typeof stored === 'string' ? Date.parse(stored) : Number.NaN;
  return Number.isNaN(at) ? undefined : at;
}

/** Does this new grant carry a window that is well-formed and already over? */
function endHasPassed(row: Record<string, unknown>, nowMs: number): boolean {
  const until = storedInstant(row[END_FIELD]);
  if (until === undefined) return false;
  const from = storedInstant(row[START_FIELD]);
  if (from !== undefined && until <= from) return false;
  return isGrantExpired({ valid_until: new Date(until) }, nowMs);
}

interface GrantTermsEngine {
  getSchema?: (object: string) => unknown;
  registerHook?: (
    event: string,
    handler: (ctx: any) => void | Promise<void>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ) => void;
  unregisterHooksByPackage?: (packageId: string) => number;
}

interface TermsFault {
  field: string;
  code: FieldErrorCode;
  message: string;
}

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** Is this term left unsaid? Absent, `null`, or text with nothing but space in it. */
const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

const endMissing = (locale: unknown): TermsFault =>
  ({ field: END_FIELD, code: 'required', message: sentence(GRANT_END_REQUIRED_COPY, locale) });
const reasonMissing = (locale: unknown): TermsFault =>
  ({ field: REASON_FIELD, code: 'required', message: sentence(GRANT_REASON_REQUIRED_COPY, locale) });

/** Is this insert the set a new account starts with? Read off the caller's own options bag: the engine copies no such mark onto the session. */
const isCreationGrant = (row: Record<string, unknown>, ctx: any): boolean =>
  isAccountCreationGrantFor(ctx?.input?.options?.context, row[HOLDER_FIELD]);

/** Does the grant table, as registered, declare the record's column? */
function declaresAccountCreation(engine: GrantTermsEngine): boolean {
  const schema = engine.getSchema?.(GRANT_OBJECT);
  const fields = isPlainRecord(schema) ? schema.fields : undefined;
  return isPlainRecord(fields) && hasOwn(fields, ACCOUNT_CREATION_FIELD);
}

/** What a new grant's row leaves unsaid, or says of a window already over. */
function newGrantFaults(row: Record<string, unknown>, ctx: any): TermsFault[] {
  if (isBlank(row[HOLDER_FIELD]) || isBlank(row[GRANT_SET_NAME_FIELD])) return [];
  const locale = ctx.session?.locale;
  const faults: TermsFault[] = [];
  if (!isCreationGrant(row, ctx)) {
    if (isBlank(row[END_FIELD])) faults.push(endMissing(locale));
    if (isBlank(row[REASON_FIELD])) faults.push(reasonMissing(locale));
  }
  if (endHasPassed(row, Date.now())) {
    faults.push({ field: END_FIELD, code: 'invalid_value', message: grantEndPassedMessage(locale) });
  }
  return faults;
}

function refuse(faults: TermsFault[]): void {
  if (faults.length > 0) throw validationFailure(faults.map((f) => f.message).join(' '), faults);
}

/** `beforeInsert`: one dispatch per row, handed the caller's row as sent. */
function onInsert(engine: GrantTermsEngine, ctx: any): void {
  if (ctx?.object !== GRANT_OBJECT || ctx?.session?.isSystem === true) return;
  const data = ctx?.input?.data;
  if (!isPlainRecord(data)) return;
  refuse(newGrantFaults(data, ctx));
  if (!declaresAccountCreation(engine)) return;
  if (isCreationGrant(data, ctx)) data[ACCOUNT_CREATION_FIELD] = true;
  else delete data[ACCOUNT_CREATION_FIELD];
}

/** `beforeUpdate`: one dispatch per matched row, `previous` bound. */
function onUpdate(engine: GrantTermsEngine, ctx: any): void {
  if (ctx?.object !== GRANT_OBJECT || ctx?.session?.isSystem === true) return;
  const data = ctx?.input?.data;
  if (!isPlainRecord(data)) return;
  const previous = isPlainRecord(ctx?.previous) ? ctx.previous : {};
  const repointed = [HOLDER_FIELD, GRANT_SET_NAME_FIELD]
    .some((column) => hasOwn(data, column) && data[column] !== previous[column]);
  if (repointed) {
    refuse(newGrantFaults({ ...previous, ...data }, ctx));
    if (previous[ACCOUNT_CREATION_FIELD] && declaresAccountCreation(engine)) data[ACCOUNT_CREATION_FIELD] = null;
    return;
  }
  const clears = (column: string) => hasOwn(data, column) && isBlank(data[column]) && !isBlank(previous[column]);
  const faults: TermsFault[] = [];
  if (clears(END_FIELD)) faults.push(endMissing(ctx.session?.locale));
  if (clears(REASON_FIELD)) faults.push(reasonMissing(ctx.session?.locale));
  refuse(faults);
}

/**
 * Bind the hooks, idempotently. Returns `false` when the engine exposes no hook
 * registry (a test double), so the caller can say so.
 */
export function registerGrantExceptionTermsHook(engine: GrantTermsEngine | null | undefined): boolean {
  if (!engine || typeof engine.registerHook !== 'function') return false;
  engine.unregisterHooksByPackage?.(GRANT_EXCEPTION_TERMS_HOOK_PACKAGE);
  const options = { object: GRANT_OBJECT, priority: HOOK_PRIORITY, packageId: GRANT_EXCEPTION_TERMS_HOOK_PACKAGE };
  engine.registerHook('beforeInsert', (ctx) => onInsert(engine, ctx), options);
  engine.registerHook('beforeUpdate', (ctx) => onUpdate(engine, ctx), options);
  return true;
}
