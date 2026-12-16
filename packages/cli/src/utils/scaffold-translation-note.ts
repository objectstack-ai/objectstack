// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The note `os g object` prints after it writes an object into a stack that
 * declares locales other than its source locale: which translation keys of
 * the new object each of those locales now lacks, and the file to add them
 * to. `os g view` prints the same note, narrowed to the label key of each
 * list view it wrote (`objects.OBJECT._views.VIEW.label`): the object's own
 * keys, and its other views', were missing before the command ran.
 *
 * ## Why the keys, and not only `generate-locale-hint.ts`'s line
 *
 * That line says the label was written in the source locale only and names
 * `os i18n check`. It names neither the keys nor the file, so a developer who
 * follows every hint the command prints still finds the new menu entry, list
 * and form in the source language, and `i18n:check --strict` red. This note
 * names both; the line still follows it.
 *
 * ## Read the way `os i18n check` reads the stack
 *
 * The keys are the issues `computeI18nCoverage` raises over the loaded stack
 * — with the scaffold in place — under `objects.OBJECT.`, in every locale but
 * the source: the same reader, the same stack fold, so adding exactly these
 * keys is what turns that check green for this object. A stack that declares
 * only its source locale raises none, and gets no note.
 *
 * ⛔ No key is written: `os g` writes the source language only, and a stub
 * copied from the source label would count as translated and hide the gap
 * (the ruling `generate-locale-hint.ts` follows).
 */

import fs from 'node:fs';
import path from 'node:path';
import chalk from 'chalk';
import { normalizeStackInput } from '@objectstack/spec';
import { loadConfig } from './config.js';
import { printWarning } from './format.js';
import { computeI18nCoverage } from './i18n-coverage.js';
import { authoringRuleUnionStack } from './stack-collections.js';

/** One note: locales lacking the same keys of the new object, uncoloured. */
export interface ObjectTranslationNote {
  locales: string[];
  headline: string;
  lines: string[];
  keys: string[];
}

/** Where a project made by `npm create objectstack` keeps a locale's bundle. */
export const translationFileFor = (locale: string): string => `src/translations/${locale}.translation.ts`;

/** `a, b, c and N more`. */
function named(locales: readonly string[]): string {
  const shown = locales.slice(0, 3).join(', ');
  return locales.length > 3 ? `${shown} and ${locales.length - 3} more` : shown;
}

/**
 * The notes for an object just written, one per group of locales lacking the
 * same keys; none when no locale lacks any. Pure: it prints nothing.
 *
 * @param objectName the object's machine name, as the scaffold wrote it
 * @param config     the project's config, loaded again with the scaffold in place
 * @param hasFile    whether the project holds `translationFileFor(locale)`
 * @param views      the keys of the list views `os g view` just wrote; the
 *                   note then names only their labels
 */
export function objectTranslationNotes(
  objectName: string,
  config: unknown,
  hasFile: (relativePath: string) => boolean,
  views?: readonly string[],
): ObjectTranslationNote[] {
  if (!config || typeof config !== 'object') return [];
  const stack = authoringRuleUnionStack(normalizeStackInput(config as Record<string, unknown>));
  const report = computeI18nCoverage(stack, { strict: true });
  const prefix = `objects.${objectName}.`;
  const viewLabels = views && new Set(views.map((view) => `${prefix}_views.${view}.label`));
  const wanted = (key: string) => (viewLabels ? viewLabels.has(key) : key.startsWith(prefix));
  const byLocale = new Map<string, string[]>();
  for (const issue of report.issues) {
    if (issue.locale === report.defaultLocale || !wanted(issue.key)) continue;
    byLocale.set(issue.locale, [...(byLocale.get(issue.locale) ?? []), issue.key]);
  }
  const groups = new Map<string, { locales: string[]; keys: string[] }>();
  for (const [locale, keys] of byLocale) {
    const group = groups.get(keys.join('\n')) ?? { locales: [], keys };
    group.locales.push(locale);
    groups.set(keys.join('\n'), group);
  }
  return [...groups.values()].map(({ locales, keys }) => {
    const files = locales.every((l) => hasFile(translationFileFor(l)));
    const where = !files
      ? `each one's bundle in the stack's \`translations\``
      : locales.length === 1 ? `\`${translationFileFor(locales[0])}\`` : `each one's \`${translationFileFor('LOCALE')}\``;
    return {
      locales,
      keys,
      headline: views
        ? `${named(locales)} ${locales.length === 1 ? 'has' : 'have'} no translation of the ${objectName} list view label yet: ` +
          `its tab and title show the ${report.defaultLocale} label there`
        : `${named(locales)} ${locales.length === 1 ? 'has' : 'have'} no translation of ${objectName} yet: ` +
          `its menu entry, list and form show the ${report.defaultLocale} labels there`,
      lines: [`Add these keys to ${where}:`],
    };
  });
}

/** Load the config at `configPath` again and print {@link objectTranslationNotes}. Never throws. */
export async function reportObjectTranslationNote(
  objectName: string,
  configPath: string,
  views?: readonly string[],
): Promise<void> {
  const root = path.dirname(configPath);
  let notes: ObjectTranslationNote[];
  try {
    const { config } = await loadConfig(configPath);
    notes = objectTranslationNotes(objectName, config, (rel) => fs.existsSync(path.join(root, rel)), views);
  } catch {
    return; // the reach line above already reported a config that does not load
  }
  for (const note of notes) {
    printWarning(note.headline);
    for (const line of note.lines) console.log(chalk.dim(`    ${line}`));
    for (const key of note.keys) console.log(chalk.white(`      ${key}`));
    console.log('');
  }
}
