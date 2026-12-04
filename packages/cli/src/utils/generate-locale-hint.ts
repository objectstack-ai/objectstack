// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one line `os g` prints, after a successful write, in a project that
 * declares locales other than its source locale.
 *
 * ## The ruling it follows
 *
 * The blank template and the Starter ship every platform locale
 * (`PLATFORM_LOCALE_TAGS`); generators write the source language only; and
 * translation completeness is `os i18n check`'s report, not a warning in
 * default `os lint`. So a scaffold's label is written once, in the source
 * locale, and the author is told so in one line that names the command that
 * lists the gaps and where translations go.
 *
 * ⛔ No translation stubs are ever written: coverage counts any string in a
 * bundle as translated, so a stub copied from the source label would read as
 * 100% and hide the very gap this line points at.
 *
 * ## Which locales count as "other"
 *
 * The locales the stack DECLARES — `i18n.supportedLocales`, plus the users'
 * `i18n.defaultLocale` on a stack that also declares `i18n.sourceLocale`
 * (`withGatedDefaultLocale`) — minus the source locale
 * (`resolveSourceLocale`: `sourceLocale`, else `defaultLocale`, else `'en'`).
 * These are the readers `os i18n check` and `os i18n extract` use, so the line
 * never names a locale those commands would not gate. Locales are compared as
 * written, the way those commands compare them. A stack that declares no
 * other locale gets no line at all.
 */

import { normalizeStackInput } from '@objectstack/spec';
import { CLI_ALIAS, printInfo } from './format.js';
import { resolveSourceLocale, withGatedDefaultLocale } from './i18n-coverage.js';
import { authoringRuleUnionStack } from './stack-collections.js';

/** How many other locales the line names before it says "and N more". */
const NAMED_LOCALES = 3;

/** The source locale and the declared locales other than it. */
export interface DeclaredOtherLocales {
  source: string;
  others: string[];
}

/**
 * The locales a loaded stack declares besides its source locale, or
 * `undefined` when it declares none (or there is no loaded stack).
 * Pure: it prints nothing.
 */
export function declaredOtherLocales(config: unknown): DeclaredOtherLocales | undefined {
  if (!config || typeof config !== 'object') return undefined;
  // Read the way `os i18n check` reads the stack, so the two cannot disagree.
  const stack = authoringRuleUnionStack(normalizeStackInput(config as Record<string, unknown>)) as {
    i18n?: { supportedLocales?: unknown };
  };
  const i18n = stack.i18n;
  if (!i18n || typeof i18n !== 'object') return undefined;
  const supported = Array.isArray(i18n.supportedLocales)
    ? i18n.supportedLocales.filter((l): l is string => typeof l === 'string' && l.length > 0)
    : [];
  const declared = withGatedDefaultLocale(supported, i18n) ?? [];
  const source = resolveSourceLocale(i18n);
  const others = Array.from(new Set(declared)).filter((locale) => locale !== source);
  return others.length > 0 ? { source, others } : undefined;
}

/** The hint's text, uncoloured. */
export function generateLocaleHintLine({ source, others }: DeclaredOtherLocales): string {
  const named = others.slice(0, NAMED_LOCALES).join(', ');
  const rest = others.length - NAMED_LOCALES;
  const list = rest > 0 ? `${named} and ${rest} more` : named;
  return (
    `Labels written in the source locale (${source}) only; this project also declares ${list}. ` +
    `Run \`${CLI_ALIAS} i18n check\` to list what is untranslated, and add translations to the stack's ` +
    `\`translations\` bundles (\`${CLI_ALIAS} i18n extract\` scaffolds them).`
  );
}

/**
 * Print the hint once, after `os g` wrote a scaffold, when the loaded stack
 * declares locales other than its source locale; print nothing otherwise.
 */
export function reportGenerateLocaleHint(config: unknown): void {
  const declared = declaredOtherLocales(config);
  if (declared) printInfo(generateLocaleHintLine(declared));
}
