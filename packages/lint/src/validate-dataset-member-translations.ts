// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The translated texts of a dataset's dimensions and measures, held to what
 * `DatasetSchema` holds the written ones to (ADR-0149 D1):
 *
 * - a `description` is at most 500 characters per locale;
 * - a `label` is not another member's synonym, or a question with that word
 *   could mean either member.
 *
 * The translation schema takes any string, so such a text passed every check. At
 * run time it is left out (`translateDataset`): the next locale of the fallback
 * chain is shown, else the text as written, and only a reader of that language
 * could notice.
 *
 * Both readings of `stack.translations` are judged: a bundle, keyed by locale,
 * and at the save door one translation ITEM, which names its `locale` itself
 * (`runtime-gate.ts`, `translation`). The limit holds for a dataset the stack
 * does not declare too. The label is judged only where the dataset is in hand,
 * and where two rows carry its name (a base and its customization) only when
 * both hold the synonym, because either may be the one served.
 */

import { DATASET_MEMBER_DESCRIPTION_MAX_LENGTH, datasetSynonymHolder } from '@objectstack/spec/ui';

import { recordsOf } from './object-graph.js';

type AnyRec = Record<string, unknown>;

export const DATASET_TRANSLATION_DESCRIPTION_TOO_LONG = 'dataset-translation-description-too-long';
export const DATASET_TRANSLATION_LABEL_IS_SYNONYM = 'dataset-translation-label-is-synonym';

export interface DatasetMemberTranslationFinding {
  severity: 'error';
  rule: typeof DATASET_TRANSLATION_DESCRIPTION_TOO_LONG | typeof DATASET_TRANSLATION_LABEL_IS_SYNONYM;
  where: string;
  /** Config path, e.g. `translations[0]["es-ES"].datasets.costs.dimensions.day.description`. */
  path: string;
  message: string;
  hint: string;
}

const MEMBER_GROUPS = [
  { key: 'dimensions', kind: 'dimension' },
  { key: 'measures', kind: 'measure' },
] as const;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/** A bundle key as a config-path member: `.en`, or `["zh-CN"]` for a tag carrying `-`. */
const memberPath = (key: string): string => (/^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`);

/** Each locale's data of one `translations` entry, with the path it sits at. */
function localesOf(entry: AnyRec, at: string): Array<{ locale: string; data: unknown; path: string }> {
  if (typeof entry.locale === 'string') return [{ locale: entry.locale, data: entry, path: at }];
  return Object.entries(entry).map(([locale, data]) => ({ locale, data, path: `${at}${memberPath(locale)}` }));
}

/** Flag every translated dataset member text the dataset's own schema refuses (module note). */
export function validateDatasetMemberTranslations(stack: AnyRec): DatasetMemberTranslationFinding[] {
  const findings: DatasetMemberTranslationFinding[] = [];
  const entries = Array.isArray(stack.translations) ? stack.translations : [];
  const declared = recordsOf(stack.datasets);
  entries.forEach((entry: unknown, index: number) => {
    if (!isRec(entry)) return;
    for (const { locale, data, path } of localesOf(entry, `translations[${index}]`)) {
      if (!isRec(data) || !isRec(data.datasets)) continue;
      for (const [dataset, texts] of Object.entries(data.datasets)) {
        if (!isRec(texts)) continue;
        const rows = declared.filter((row) => row.name === dataset);
        for (const { key, kind } of MEMBER_GROUPS) {
          const members = texts[key];
          if (!isRec(members)) continue;
          for (const [member, text] of Object.entries(members)) {
            if (!isRec(text)) continue;
            const where = `locale "${locale}" · dataset "${dataset}" · ${kind} "${member}"`;
            const at = `${path}.datasets${memberPath(dataset)}.${key}${memberPath(member)}`;
            const { description, label } = text;
            if (typeof description === 'string' && description.length > DATASET_MEMBER_DESCRIPTION_MAX_LENGTH) {
              findings.push({
                severity: 'error',
                rule: DATASET_TRANSLATION_DESCRIPTION_TOO_LONG,
                where,
                path: `${at}.description`,
                message:
                  `the translated description is ${description.length} characters, and a member description is at most ` +
                  `${DATASET_MEMBER_DESCRIPTION_MAX_LENGTH} per locale, so readers of this language are shown ` +
                  'another text in its place.',
                hint:
                  'Shorten the translation to one or two sentences of business definition. What the dataset as a whole ' +
                  `covers belongs in \`datasets.${dataset}.description\`, which has no such limit.`,
              });
            }
            if (typeof label !== 'string' || rows.length === 0) continue;
            const holders = rows.map((row) => datasetSynonymHolder(row, key, member, label));
            const holder = holders[0];
            if (!holder || holders.includes(undefined)) continue;
            const other = `${holder.group === 'measures' ? 'measure' : 'dimension'} "${holder.name}"`;
            findings.push({
              severity: 'error',
              rule: DATASET_TRANSLATION_LABEL_IS_SYNONYM,
              where,
              path: `${at}.label`,
              message:
                `the translated label "${label}" is also the synonym "${holder.synonym}" of ${other} in this dataset, ` +
                'once case, width, spacing, `_` and `-` are folded. A word answers to one member, so readers of this ' +
                'language are shown another label in its place.',
              hint:
                `Translate the label with another word, or remove "${holder.synonym}" from the synonyms of ${other}.`,
            });
          }
        }
      }
    }
  });
  return findings;
}
