// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { resolveLocalizationContext, type PluginContext } from '@objectstack/core';
import { resolveSignedInUserLocale } from '@objectstack/plugin-hono-server';
import type { ExecutionContext } from '@objectstack/spec/kernel';

/**
 * The language and time zone a print's browser page is opened in, for the
 * caller the print renders as. Without them the headless browser answers its
 * own (`en-US`, and its container's zone), so the PDF reads differently from
 * the same page on the caller's own screen.
 *
 * No resolver of its own: both values come from the readers behind
 * `GET /auth/me/localization`, the answer the console formats with.
 *
 *  - **Language**: `resolveSignedInUserLocale` (`@objectstack/plugin-hono-server`),
 *    first answer wins: the caller's saved `sys_user.locale`; the language the
 *    call was made in (`context.locale`, which the print door fills from the
 *    request's top `Accept-Language` tag), when the app lists it; the
 *    organization's `localization.locale`, then the app's
 *    `i18n.defaultLocale`; the platform's `en-US` floor.
 *  - **Time zone**: `resolveLocalizationContext` (`@objectstack/core`): the
 *    organization's `localization.timezone`, else the platform's `UTC` floor.
 *    The platform stores no time zone per user, so there is no such step.
 *
 * A courtesy, never a reason to refuse a print: a value `Intl` does not accept
 * is left out and logged, and so is a read that fails.
 */

/** What the browser page is opened in. An absent member leaves the browser's own default. */
export interface PrintLocale {
  /** A BCP-47 language tag. */
  locale?: string;
  /** An IANA time zone. */
  timezoneId?: string;
}

/** The parts of the kernel read here. */
type LocaleHost = Pick<PluginContext, 'getService' | 'logger'>;

/** Whether `Intl` accepts `tag` as a language tag (`zh_CN` is not one). */
function isLanguageTag(tag: string): boolean {
  try {
    return Intl.getCanonicalLocales(tag).length > 0;
  } catch {
    return false;
  }
}

/** Resolve the caller's language and time zone. Never throws. */
export async function resolvePrintLocale(host: LocaleHost, context: ExecutionContext): Promise<PrintLocale> {
  const optional = (name: string): unknown => {
    try {
      return host.getService<unknown>(name) ?? undefined;
    } catch {
      return undefined;
    }
  };
  const warn = (what: string): void => host.logger.warn(`[print] ${what}`);
  const usable = (tag: string | undefined, otherwise: string): string | undefined => {
    if (tag === undefined || isLanguageTag(tag)) return tag;
    warn(`${JSON.stringify(tag)} is not a language tag, so ${otherwise}`);
    return undefined;
  };
  const userId = context.userId;
  if (!userId) return {};
  const tenantId = context.tenantId ?? undefined;
  try {
    const [locale, { timezone }] = await Promise.all([
      resolveSignedInUserLocale({
        ctx: { getService: <T>(name: string) => optional(name) as T | undefined, logger: host.logger },
        userId,
        tenantId,
        acceptLanguage: usable(context.locale ?? undefined, 'the print uses the language the caller saved or the organization’s'),
      }),
      resolveLocalizationContext({ ql: optional('objectql'), settings: optional('settings'), organizationId: tenantId, userId }),
    ]);
    // The zone needs no check here: the resolver answers only one `Intl` accepts.
    return { locale: usable(locale, 'the print uses the browser’s own language'), timezoneId: timezone };
  } catch (err) {
    warn(
      `the language and time zone of user ${userId} could not be read, so the print uses the browser’s own: ` +
        String((err as Error)?.message ?? err),
    );
    return {};
  }
}
