/**
 * Whether the server refuses a change to the default currency because it is in
 * use (ADR-0144 D4, objectstack#41037), read off the page it served.
 *
 * The server states that lock as the page's live-status banner, and states
 * something on this page exactly while something uses the currency, or while
 * the database has recorded it (`localizationCurrencyLiveStatus` in
 * `service-settings`). Its write predicate refuses a change to a SET currency
 * under that same condition, so the banner beside a currency that holds a value
 * IS the lock:
 *
 *  - No banner: nothing uses the currency and none is recorded.
 *  - A banner over an unset currency asks for one to be chosen; choosing passes.
 *  - An `error` banner says the server could not read the status, so it states
 *    no lock, and a save is judged by the server.
 *  - A value from `env` is refused for the pin, which has its own chip.
 *
 * `locked` on the served value does not answer this. The server sets it once
 * the currency is recorded in the database (`localization-currency-record.ts`):
 * at the next boot, or at the next exchange rate or converted row. A currency
 * chosen while something already needed it is refused from that save on, and
 * reads `locked: false` until then.
 */

import { CURRENCY_KEY, LOCALIZATION_NAMESPACE } from './firstRunChecklistLogic';
import type { SettingsNamespacePayload, Specifier } from './types';

/** `SETTINGS_LIVE_STATUS_BANNER_ID` in `service-settings`: reserved, no manifest declares it. */
const LIVE_STATUS_BANNER_ID = 'live_status';

/** The part of the served page the lock is read off. */
type ServedSettings = Pick<SettingsNamespacePayload, 'manifest' | 'values'>;

/** The banner that states the lock, or `undefined` while the currency is not locked by its use. */
function currencyLockBanner(namespace: string, served: ServedSettings): Specifier | undefined {
  if (namespace !== LOCALIZATION_NAMESPACE) return undefined;
  const currency = served.values[CURRENCY_KEY];
  if (!currency || currency.source === 'env') return undefined;
  if (currency.value === null || currency.value === undefined || currency.value === '') return undefined;
  return served.manifest.specifiers.find(
    (s) => s.type === 'info_banner' && s.id === LIVE_STATUS_BANNER_ID && s.bannerSeverity !== 'error',
  );
}

export function isCurrencyLockedInUse(namespace: string, served: ServedSettings): boolean {
  return currencyLockBanner(namespace, served) !== undefined;
}

/**
 * What uses the currency and when it can change again, in the server's words
 * and the caller's language; `undefined` while it is not locked. For a form
 * that does not draw the page's banner (the first-run checklist).
 */
export function currencyLockStatement(namespace: string, served: ServedSettings): string | undefined {
  return currencyLockBanner(namespace, served)?.bannerText;
}
