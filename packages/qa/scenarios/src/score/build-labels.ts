// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the build under test calls its own objects and dataset members
 * (#43791): the label it gives each, the plural one, and their Chinese
 * translations, read by `scenario-screens.ts` `buildLabelsOf` off the artifact
 * the app was booted from. An agent sees those labels in the app and cites
 * them (`来源：发票`) and counts by them (`共有 3 个客户`), so the graders read
 * them beside the card's own names: in a citation, where a number is tied to
 * the object it counts, and where a hidden object is said absent
 * (`没有客户这个对象`; {@link labelledTexts}).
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
 * What stands where another thing's longer name was. As long as the name, so a
 * place in the text stays where it is, and a Chinese letter, so the place still
 * reads as a word and bounds no Latin one.
 */
const COVER = '某';

/** `text` with every name of `longer` that holds one of `forms` inside it covered ({@link COVER}): that place is the other thing's. */
function withoutLongerNames(text: string, forms: readonly string[], longer: readonly string[]): string {
  return longer
    .filter((o) => o.length > forms[0]!.length && o.includes(forms[0]!) && !forms.includes(o))
    .sort((a, b) => b.length - a.length)
    .reduce((t, o) => t.replace(placesOf(o, 'giu'), (m) => COVER.repeat(m.length)), text);
}

/**
 * Does `text` name the thing the build calls by `labels`? `rivals` are the
 * names of what it must be told apart from: a label that is one of them names
 * nothing. `others` are the names of everything else the build holds: where
 * one of them holds the label inside it, that place is the other's.
 */
export function namedByLabel(text: string, labels: readonly string[], rivals: readonly string[], others: readonly string[] = rivals): boolean {
  const shared = formsOf(rivals);
  const longer = [...formsOf(others)];
  const read = spelled(text);
  return labels
    .map((label) => [...formsOf([label])])
    .filter((forms) => forms.length > 0 && !forms.some((f) => shared.has(f)))
    .some((forms) => {
      const own = withoutLongerNames(read, forms, longer);
      return forms.some((f) => placesOf(f).test(own));
    });
}

/** The names of every object but `object`: its machine name, its build labels and the card's names for it. */
function otherObjects(object: string, build: BuildLabels | undefined, cardNames: Readonly<Record<string, readonly string[]>>): string[] {
  return [...new Set([...Object.keys(build?.objects ?? {}), ...Object.keys(cardNames)])].filter((o) => o !== object).flatMap((o) => [o, ...(build?.objects[o] ?? []), ...(cardNames[o] ?? [])]);
}

/** `names` as a text writes them: the forms they are compared by, and each in the width it was written in. */
const writtenForms = (names: readonly string[]): string[] => [...new Set([...formsOf(names), ...names.map((n) => n.trim().toLowerCase()).filter((n) => n !== '')])];

/**
 * A pattern for the name of any object but `object` ({@link otherObjects}),
 * none of its own names among them; `undefined` when there is none. An object
 * whose Chinese name begins with one of `object`'s goes by the rest of it too:
 * beside `客户`, `联系人` is the `客户联系人`.
 */
export function otherNamesPattern(object: string, build: BuildLabels | undefined, cardNames: Readonly<Record<string, readonly string[]>> = {}): string | undefined {
  const own = new Set(writtenForms([object, ...(build?.objects[object] ?? []), ...(cardNames[object] ?? [])]));
  const named = writtenForms(otherObjects(object, build, cardNames));
  const rest = named.flatMap((f) => [...own].filter((o) => f.startsWith(o)).map((o) => f.slice(o.length))).filter((r) => /^\p{Script=Han}{2,}$/u.test(r));
  const others = [...new Set([...named, ...rest])].filter((f) => !own.has(f));
  return others.length === 0 ? undefined : others.map((f) => placesOf(f).source).join('|');
}

/**
 * Does one of `sourceLines` cite `object` by a label of the build? Told apart
 * from every other object by its machine name, its build labels and the card's
 * names for it (`cardNames`).
 */
export function citedByBuildLabel(sourceLines: readonly string[], object: string, build: BuildLabels | undefined, cardNames: Readonly<Record<string, readonly string[]>> = {}): boolean {
  const labels = build?.objects[object];
  if (build === undefined || labels === undefined) return false;
  const rivals = otherObjects(object, build, cardNames);
  return sourceLines.some((l) => namedByLabel(l, labels, rivals));
}

/** `客户联系人` and `客户的联系人`, for a Chinese label `客户` (its one form) and another thing's name `联系人`. */
const ownedBy = (forms: readonly string[], others: readonly string[]): string[] =>
  forms.filter((f) => /\p{Script=Han}$/u.test(f)).flatMap((f) => others.filter((o) => /^\p{Script=Han}/u.test(o)).flatMap((o) => [`${f}${o}`, `${f}的${o}`]));

/**
 * `text` as each label of the build that names `object` reads it: the label,
 * and the text with every longer name of another object that holds the label
 * covered, so `3 个客户联系人` counts no `客户`. It counts none either where the
 * other object goes by `联系人` alone: a Chinese label straight before another
 * object's name, with or without `的`, only says whose they are. The covered
 * text is as long as `text`: a number stands at the same place in both. A label
 * another object shares, or that is the card's name of another, names nothing
 * and is left out.
 */
export function labelledTexts(text: string, object: string, build: BuildLabels | undefined, cardNames: Readonly<Record<string, readonly string[]>> = {}): Array<{ label: string; text: string }> {
  const labels = build?.objects[object];
  if (build === undefined || labels === undefined) return [];
  const rivals = otherObjects(object, build, cardNames);
  const shared = formsOf(rivals);
  const longer = writtenForms(rivals);
  return labels
    .map((label) => ({ label: label.trim(), forms: [...formsOf([label])] }))
    .filter(({ forms }) => forms.length > 0 && !forms.some((f) => shared.has(f)))
    .map(({ label, forms }) => ({ label, text: withoutLongerNames(text, forms, [...longer, ...ownedBy(forms, longer)]) }));
}
