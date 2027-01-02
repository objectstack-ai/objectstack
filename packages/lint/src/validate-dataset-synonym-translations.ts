// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A synonym in a dataset that is also the label another member of it has in a
 * published translation (#48415).
 *
 * Within one dataset a word answers to one member (ADR-0149 D1), so at run time
 * such a translated label is left out: `translateDataset` shows the next
 * language of the fallback chain, else the label as written. The publish of the
 * translation is refused (`dataset-translation-label-is-synonym`,
 * `validate-dataset-member-translations.ts`). This rule says the same on the
 * opposite order, where the translation is there first and the dataset write
 * adds the synonym.
 *
 * Advisory, never a refusal: the dataset is valid and answers in every
 * language, and one label falls back in the languages named.
 *
 * It judges the `servedTranslations` the runtime gate hands it on a `dataset`
 * write: the i18n catalog readers are served, packaged and stored translations
 * in one. The CLI commands hand none, because there the translation rule judges
 * the stack's own bundles and refuses the same clash. Two words are one by
 * `datasetSynonymHolder`, the comparison of the run time.
 */

import { datasetSynonymHolder } from '@objectstack/spec/ui';

import { collectionEntries } from './collection-entries.js';
import type { UserTextParams } from './finding-user-text.js';

type AnyRec = Record<string, unknown>;

export const DATASET_SYNONYM_HIDES_TRANSLATED_LABEL = 'dataset-synonym-hides-translated-label';

export interface DatasetSynonymTranslationFinding {
  /** Always `warning`: see the module note. */
  severity: 'warning';
  rule: typeof DATASET_SYNONYM_HIDES_TRANSLATED_LABEL;
  where: string;
  /** Config path of the synonym, e.g. `datasets[0].measures[1].synonyms[2]`. */
  path: string;
  message: string;
  hint: string;
  /**
   * What the user sentence interpolates
   * (`validate-dataset-synonym-translations.user-text.ts`): `synonym`, the
   * `languages` by their tags, and `holder` and `member`, each by its stored
   * label, else its API name.
   */
  userTextParams?: UserTextParams;
}

const MEMBER_GROUPS = [
  { key: 'dimensions', kind: 'dimension' },
  { key: 'measures', kind: 'measure' },
] as const;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/** A member's stored label when it is a non-blank string, else its API name. */
const userTextName = (member: AnyRec, name: string): string =>
  typeof member.label === 'string' && member.label.trim() !== '' ? member.label : name;

/** The label `data`, one language of the catalog, gives a dataset's member. */
function translatedLabel(data: unknown, dataset: string, group: string, member: string): string | undefined {
  let at: unknown = data;
  for (const key of ['datasets', dataset, group, member, 'label']) at = isRec(at) ? at[key] : undefined;
  return typeof at === 'string' ? at : undefined;
}

/**
 * Flag each synonym of a dataset that hides another member's label in a served
 * translation, once per pair of words, with every language it happens in.
 */
export function validateDatasetSynonymTranslations(
  stack: AnyRec,
  servedTranslations?: Readonly<Record<string, unknown>>,
): DatasetSynonymTranslationFinding[] {
  if (servedTranslations === undefined) return [];
  const findings: DatasetSynonymTranslationFinding[] = [];
  const languages = Object.entries(servedTranslations);
  for (const { rec: dataset, path } of collectionEntries(stack.datasets, 'datasets')) {
    const datasetName = dataset.name;
    if (typeof datasetName !== 'string') continue;
    for (const { key, kind } of MEMBER_GROUPS) {
      for (const member of Array.isArray(dataset[key]) ? dataset[key] : []) {
        if (!isRec(member) || typeof member.name !== 'string') continue;
        const memberName = member.name;
        /** By the synonym's path: the holder, and the languages whose label it hides. */
        const clashes = new Map<string, { holder: AnyRec; holderKind: string; synonym: string; label: string; locales: string[] }>();
        for (const [locale, data] of languages) {
          const label = translatedLabel(data, datasetName, key, memberName);
          const found = label === undefined ? undefined : datasetSynonymHolder(dataset, key, memberName, label);
          if (label === undefined || found === undefined) continue;
          const list = dataset[found.group] as unknown[];
          const index = list.findIndex((m) => isRec(m) && m.name === found.name
            && Array.isArray(m.synonyms) && m.synonyms.includes(found.synonym));
          const holder = list[index] as AnyRec;
          const at = `${path}.${found.group}[${index}].synonyms[${(holder.synonyms as unknown[]).indexOf(found.synonym)}]`;
          const clash = clashes.get(at);
          if (clash) clash.locales.push(locale);
          else {
            clashes.set(at, {
              holder, holderKind: found.group === 'measures' ? 'measure' : 'dimension', synonym: found.synonym, label, locales: [locale],
            });
          }
        }
        for (const [at, { holder, holderKind, synonym, label, locales }] of clashes) {
          const tags = locales.sort().join(', ');
          findings.push({
            severity: 'warning',
            rule: DATASET_SYNONYM_HIDES_TRANSLATED_LABEL,
            where: `dataset "${datasetName}" ${holderKind} "${String(holder.name)}"`,
            path: at,
            message:
              `the synonym "${synonym}" is also the translated label "${label}" of ${kind} "${memberName}" in ${tags}, ` +
              'once case, width, spacing, `_` and `-` are folded. A word answers to one member, so readers of ' +
              `${tags} are shown another label for ${kind} "${memberName}" in place of that translation.`,
            hint:
              `Remove the synonym "${synonym}", or translate the label of ${kind} "${memberName}" with another word.`,
            userTextParams: {
              synonym,
              languages: tags,
              holder: userTextName(holder, String(holder.name)),
              member: userTextName(member, memberName),
            },
          });
        }
      }
    }
  }
  return findings;
}
