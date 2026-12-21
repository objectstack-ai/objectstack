// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A new `sys_user_permission_set` grant whose end date has already passed is
 * refused (`400 VALIDATION_FAILED`, `invalid_value` at `valid_until`).
 *
 * [ADR-0091 D1/D2] A grant is inactive at and after its `valid_until`, so one
 * written with a passed end date confers nothing, ever. Stored with a 201, it
 * told the administrator that a person had been given access they never got.
 *
 * ## What is judged
 *
 * An INSERT by a non-system writer, every row of it, through every door that
 * reaches the engine (the data door, `POST /batch`, an MCP tool, a flow run as
 * its user). "Passed" is core's `isGrantExpired`, the predicate the resolver's
 * window is read by, asked of the instant the row will be stored with, so the
 * door and the resolver never disagree.
 *
 * ## What is not
 *
 * - An UPDATE. Setting `valid_until` to now is how Setup ends a grant and keeps
 *   its row as history; that write stays accepted.
 * - A grant with no `valid_until`: ADR-0091 D1 gives it the meaning "never
 *   expires".
 * - An `isSystem` write: seed replay and the platform's reconcilers store the
 *   window they were given.
 * - A value the engine answers itself: one that is no datetime
 *   (`invalid_date`), and a window that ends at or before its own `valid_from`
 *   (the object's `validity_window_order` rule).
 *
 * An engine hook, not a middleware, at the priority of the grant's other value
 * refusals (`grant-permission-set-name.ts`): after the guards that refuse on
 * authority.
 */

import { isGrantExpired, isUninterpretableTemporalComparand, resolveLocale, temporalStorageForm } from '@objectstack/core';
import type { FieldErrorCode } from '@objectstack/spec/api';
import { isPlainRecord } from '@objectstack/spec/data';
import { validationFailure } from '@objectstack/types';
import { GRANT_OBJECT } from './grant-permission-set-name.js';

const END_FIELD = 'valid_until';
const START_FIELD = 'valid_from';

/** The `packageId` the hook registers under, so a re-run of `start()` replaces it. */
export const GRANT_EXCEPTION_TERMS_HOOK_PACKAGE = 'plugin-security:grant-exception-terms';

const HOOK_PRIORITY = 30;

/** The refusal, per platform locale; English is the fallback. It names the field as Setup labels it. */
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

type CopyLocale = keyof typeof GRANT_END_PASSED_COPY;
const COPY_LOCALES = Object.keys(GRANT_END_PASSED_COPY);

/** The refusal's sentence in the writer's language, else English. */
export function grantEndPassedMessage(locale?: unknown): string {
  const picked = typeof locale === 'string' && locale ? resolveLocale(locale, COPY_LOCALES) : undefined;
  return GRANT_END_PASSED_COPY[(picked ?? 'en') as CopyLocale];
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
  registerHook?: (
    event: string,
    handler: (ctx: any) => void | Promise<void>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ) => void;
  unregisterHooksByPackage?: (packageId: string) => number;
}

/** `beforeInsert`: one dispatch per row, handed the caller's row as sent. */
function onInsert(ctx: any): void {
  if (ctx?.object !== GRANT_OBJECT || ctx?.session?.isSystem === true) return;
  const data = ctx?.input?.data;
  if (!isPlainRecord(data) || !endHasPassed(data, Date.now())) return;
  const message = grantEndPassedMessage(ctx.session?.locale);
  const code: FieldErrorCode = 'invalid_value';
  throw validationFailure(message, [{ field: END_FIELD, code, message }]);
}

/**
 * Bind the hook, idempotently. Returns `false` when the engine exposes no hook
 * registry (a test double), so the caller can say so.
 */
export function registerGrantExceptionTermsHook(engine: GrantTermsEngine | null | undefined): boolean {
  if (!engine || typeof engine.registerHook !== 'function') return false;
  engine.unregisterHooksByPackage?.(GRANT_EXCEPTION_TERMS_HOOK_PACKAGE);
  engine.registerHook('beforeInsert', onInsert, {
    object: GRANT_OBJECT,
    priority: HOOK_PRIORITY,
    packageId: GRANT_EXCEPTION_TERMS_HOOK_PACKAGE,
  });
  return true;
}
