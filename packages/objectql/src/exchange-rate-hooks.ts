// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44741, ADR-0144 D3] An exchange rate states how many units of a FOREIGN
 * currency one unit of the home currency buys, so a rate row for the home
 * currency itself says nothing: the conversion takes rate 1 there and never
 * looks one up. Such a row is refused at the write.
 *
 * The rule is {@link refuseHomeCurrencyRate}. The write asks it in the hooks
 * bound here; the `validate()` preview, and so an import's dry run, asks it in
 * `previewHomeAmounts`. The home currency is the one the row would convert
 * under: that of the row's organization.
 *
 * Every writer is judged, system writes included. Two writes are not:
 *
 * - One whose organization is not known: a system create that names none
 *   outside the `single` posture. The deployment's own setting may not be that
 *   organization's.
 * - A create whose row names an organization other than the caller's. The
 *   organization wall answers it, and a refusal here would tell the caller
 *   another organization's home currency.
 *
 * An update is judged when it writes the currency, the rate or the date
 * ({@link RATE_FIELDS}), so a row stored before this rule can still be deleted,
 * given a foreign currency, or have its author's reference cleared.
 */

import { EXCHANGE_RATE_OBJECT, RATE_FIELDS, refuseHomeCurrencyRate } from './home-amount-projection.js';
import { enginePostureOf } from './work-calendar-service.js';

/** The hooks' owner on the engine. */
export const EXCHANGE_RATE_HOOK_PACKAGE = 'objectql:exchange-rate';

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const organizationOf = (value: unknown): string | undefined =>
  value === undefined || value === null || value === '' ? undefined : String(value);

export interface ExchangeRateHookEngine {
  registerHook(event: string, handler: (ctx: any) => unknown, options?: { object?: string | string[]; packageId?: string }): void;
  unregisterHooksByPackage?(packageId: string): unknown;
}

/** Bind the refusal on `engine`; `homeCurrencyOf` answers an organization's `localization.currency`. */
export function installExchangeRateHooks(
  engine: ExchangeRateHookEngine,
  homeCurrencyOf: (organizationId: string | undefined) => Promise<string | undefined>,
): void {
  engine.unregisterHooksByPackage?.(EXCHANGE_RATE_HOOK_PACKAGE);
  const judge = async (image: Row, organizationId: string | undefined): Promise<void> => {
    if (organizationId === undefined && enginePostureOf(engine) !== 'single') return;
    await refuseHomeCurrencyRate(image, () => homeCurrencyOf(organizationId));
  };
  const options = { object: EXCHANGE_RATE_OBJECT, packageId: EXCHANGE_RATE_HOOK_PACKAGE };
  engine.registerHook('beforeInsert', async (ctx: any) => {
    const row = ctx?.input?.data;
    if (!isRow(row)) return;
    const own = organizationOf(row.organization_id);
    const active = organizationOf(ctx?.session?.organizationId);
    if (own !== undefined && own !== active && ctx?.session?.isSystem !== true) return;
    await judge(row, own ?? active);
  }, options);
  engine.registerHook('beforeUpdate', async (ctx: any) => {
    const patch = ctx?.input?.data;
    if (!isRow(patch) || !RATE_FIELDS.some((field) => field in patch)) return;
    const image = { ...(isRow(ctx?.previous) ? ctx.previous : {}), ...patch };
    await judge(image, organizationOf(image.organization_id) ?? organizationOf(ctx?.session?.organizationId));
  }, options);
}
