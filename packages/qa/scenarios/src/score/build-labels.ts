// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the build under test calls its own objects and dataset members
 * (#43791): the label it gives each, the plural one, and their Chinese
 * translations, read by `scenario-screens.ts` `buildLabelsOf` off the artifact
 * the app was booted from. An agent sees those labels in the app and cites
 * them (`来源：发票`), so the graders read them beside the card's own names.
 *
 * A build's label is read more strictly than a card's name, because a build
 * may call two things nearly the same:
 *
 *   - a label two things share names neither of them by itself;
 *   - a label standing inside a longer name of another thing is that other
 *     thing's name there: `来源：发票明细` cites the invoice line, not the
 *     invoice, while `来源：发票、发票明细` cites both.
 *
 * Pure text, no artifact and no other grader, so the narrow `./score` entry
 * stays as light as it was.
 */

/** The labels one build gives, as the reader of its screens meets them. */
export interface BuildLabels {
  /** By object machine name. */
  objects: Readonly<Record<string, readonly string[]>>;
  /** By `<dataset>.<measure>`. */
  measures: Readonly<Record<string, readonly string[]>>;
}

/** `text` as names are compared: one letter case, one width. */
const spelled = (text: string): string => text.normalize('NFKC').toLowerCase().trim();

/** `name` and, for one ending in a Latin letter, its English plural. */
export function nameForms(name: string): string[] {
  if (!/[A-Za-z]$/.test(name)) return [name];
  return [name, /(?:s|x|z|ch|sh)$/i.test(name) ? `${name}es` : /[^aeiou]y$/i.test(name) ? `${name.slice(0, -1)}ies` : `${name}s`];
}

/** `form` as a text writes it: a whole word where it begins or ends with a Latin letter or a digit; Chinese needs no boundary. */
export function placesOf(form: string, flags = 'gu'): RegExp {
  const word = /[\p{Script=Latin}\p{N}]/u;
  const before = word.test(form[0]!) ? '(?<![\\p{Script=Latin}\\p{N}])' : '';
  const after = word.test(form[form.length - 1]!) ? '(?![\\p{Script=Latin}\\p{N}])' : '';
  return new RegExp(`${before}${form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${after}`, flags);
}

const formsOf = (names: readonly string[]): Set<string> => new Set(names.map(spelled).filter((n) => n !== '').flatMap(nameForms));

/**
 * Does `text` name the thing the build calls by `labels`? `rivals` are the
 * names of what it must be told apart from: a label that is one of them names
 * nothing. `others` are the names of everything else the build holds: where
 * one of them holds the label inside it, that place is the other's.
 */
export function namedByLabel(text: string, labels: readonly string[], rivals: readonly string[], others: readonly string[] = rivals): boolean {
  const shared = formsOf(rivals);
  const longer = [...formsOf(others)].sort((a, b) => b.length - a.length);
  const read = spelled(text);
  return labels
    .map((label) => [...formsOf([label])])
    .filter((forms) => forms.length > 0 && !forms.some((f) => shared.has(f)))
    .some((forms) => {
      const own = longer.filter((o) => o.length > forms[0]!.length && o.includes(forms[0]!) && !forms.includes(o)).reduce((t, o) => t.replace(placesOf(o), ' '), read);
      return forms.some((f) => placesOf(f).test(own));
    });
}

/**
 * Does one of `sourceLines` cite `object` by a label of the build? Told apart
 * from every other object by its machine name, its build labels and the card's
 * names for it (`cardNames`).
 */
export function citedByBuildLabel(sourceLines: readonly string[], object: string, build: BuildLabels | undefined, cardNames: Readonly<Record<string, readonly string[]>> = {}): boolean {
  const labels = build?.objects[object];
  if (build === undefined || labels === undefined) return false;
  const rivals = [...new Set([...Object.keys(build.objects), ...Object.keys(cardNames)])].filter((o) => o !== object).flatMap((o) => [o, ...(build.objects[o] ?? []), ...(cardNames[o] ?? [])]);
  return sourceLines.some((l) => namedByLabel(l, labels, rivals));
}
