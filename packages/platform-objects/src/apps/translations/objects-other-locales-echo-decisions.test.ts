// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #43554 — the `objects` bundle in the seven locales that have no echo-decision
// ledger of their own: ar, de, fr, ko, pt-BR, ru, zh-Hant.
//
// Whole objects of the bundle (calendar subscriptions, units of measure,
// metadata commits) read English in these locales, because a new leaf arrives in
// every locale as a `--fill=default` copy and nobody had authored it. This file
// pins one leaf per kind of text as authored. As in the zh-CN, ja-JP and es-ES
// ledgers, it does NOT assert that no other leaf reads its `en` source.

import { describe, it, expect } from 'vitest';

import { enObjects } from './en.objects.generated.js';
import { arObjects } from './ar.objects.generated.js';
import { arGeneratedSourceHashes } from './ar.source-hashes.generated.js';
import { deObjects } from './de.objects.generated.js';
import { deGeneratedSourceHashes } from './de.source-hashes.generated.js';
import { frObjects } from './fr.objects.generated.js';
import { frGeneratedSourceHashes } from './fr.source-hashes.generated.js';
import { koObjects } from './ko.objects.generated.js';
import { koGeneratedSourceHashes } from './ko.source-hashes.generated.js';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { ptBRGeneratedSourceHashes } from './pt-BR.source-hashes.generated.js';
import { ruObjects } from './ru.objects.generated.js';
import { ruGeneratedSourceHashes } from './ru.source-hashes.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';
import { zhHantGeneratedSourceHashes } from './zh-Hant.source-hashes.generated.js';

/** Every string leaf of a bundle, keyed by its dotted path. */
function flatten(node: unknown, prefix = '', out = new Map<string, string>()): Map<string, string> {
  if (typeof node === 'string') {
    out.set(prefix, node);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}

const EN = flatten(enObjects);

const LOCALES = {
  ar: { bundle: flatten(arObjects), hashes: arGeneratedSourceHashes },
  de: { bundle: flatten(deObjects), hashes: deGeneratedSourceHashes },
  fr: { bundle: flatten(frObjects), hashes: frGeneratedSourceHashes },
  ko: { bundle: flatten(koObjects), hashes: koGeneratedSourceHashes },
  'pt-BR': { bundle: flatten(ptBRObjects), hashes: ptBRGeneratedSourceHashes },
  ru: { bundle: flatten(ruObjects), hashes: ruGeneratedSourceHashes },
  'zh-Hant': { bundle: flatten(zhHantObjects), hashes: zhHantGeneratedSourceHashes },
} as const;

const ALL = Object.keys(LOCALES) as (keyof typeof LOCALES)[];

/**
 * One leaf per kind of text the card found in English (a button, a question, a
 * refusal, an empty state, an ordinary label), pinned translated in all seven.
 */
const TRANSLATED: readonly string[] = [
  'sys_user._actions.remove_sso_user.label',
  'sys_user._actions.remove_sso_user.confirmText',
  'sys_calendar_feed.label',
  'sys_calendar_feed._views.mine.emptyState.title',
  'sys_calendar_feed._actions.reset_calendar_feed.confirmText',
  'sys_sso_provider.fields.sign_out_of_idp.label',
  'sys_metadata_commit.label',
  'sys_unit.label',
  'sys_unit._validations.unit_code_immutable.message',
  'sys_standard_unit_setting._views.all_settings.emptyState.message',
];

describe('#43554 — the texts the card found in English are authored', () => {
  it.each(ALL)('%s reads its own words where the card found English, with no provenance row left', (locale) => {
    const { bundle, hashes } = LOCALES[locale];
    for (const path of TRANSLATED) {
      expect(EN.get(path), `en ${path} is gone`).toBeTypeOf('string');
      expect(bundle.get(path), `${locale} ${path} is missing`).toBeTypeOf('string');
      expect(bundle.get(path), `${locale} ${path} reads its en source again`).not.toBe(EN.get(path));
      expect(hashes[`objects.${path}`], `${locale} ${path} is still recorded as an extractor fill`).toBeUndefined();
    }
  });
});
