// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The words a dataset's members answer to, compared. A module of its own, so
// the dataset translation (`translateDataset`) reads them and loads no schema.

/**
 * [ADR-0149 D1/D3] The ONE normalization a vocabulary term is compared under —
 * the dataset's uniqueness validation (`DatasetSchema`) and the dataset tools' term matcher
 * call this same function, so whether two words are "the same word" has one
 * answer everywhere.
 *
 * NFKC (full-width and compatibility forms fold to their plain spelling), then
 * Unicode lower case, then `_` and `-` fold to a space, then every run of
 * whitespace collapses to one space and the ends are trimmed — so
 * `total_amount`, `Total Amount` and `ＴＯＴＡＬ－ＡＭＯＵＮＴ` are one term. Equality
 * after this is a match; a substring, a stem or a neighbour is not.
 */
export function normalizeDatasetTerm(term: string): string {
  return term.normalize('NFKC').toLowerCase().replace(/[_-]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** A dataset member as {@link datasetSynonymHolder} names it. */
export interface DatasetSynonymHolder {
  group: 'dimensions' | 'measures';
  name: string;
  /** The synonym as written on that member. */
  synonym: string;
}

/**
 * The OTHER dimension or measure of `dataset` that lists `label` among its
 * `synonyms`, after {@link normalizeDatasetTerm}; `undefined` when none does.
 * `DatasetSchema` refuses a dataset where a member's label is another member's
 * synonym, so a translated label is asked this before it is put in place.
 * Reads any shape: what is no member or no string is passed over.
 */
export function datasetSynonymHolder(
  dataset: { dimensions?: unknown; measures?: unknown },
  group: 'dimensions' | 'measures',
  member: string,
  label: string,
): DatasetSynonymHolder | undefined {
  const word = normalizeDatasetTerm(label);
  if (word.length === 0) return undefined;
  for (const holderGroup of ['dimensions', 'measures'] as const) {
    const list = dataset[holderGroup];
    if (!Array.isArray(list)) continue;
    for (const holder of list as Array<{ name?: unknown; synonyms?: unknown } | null | undefined>) {
      const name = holder?.name;
      if (typeof name !== 'string' || !Array.isArray(holder?.synonyms)) continue;
      if (holderGroup === group && name === member) continue;
      const synonym = holder.synonyms.find((s): s is string => typeof s === 'string' && normalizeDatasetTerm(s) === word);
      if (synonym !== undefined) return { group: holderGroup, name, synonym };
    }
  }
  return undefined;
}
