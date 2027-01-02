// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Recipient-vocabulary guard for the ADR-0090 P1 rename (sys_role → sys_position),
// the plugin-sharing half of #8735.
//
// `sys_record_share` and `sys_sharing_rule` describe the SAME recipient
// vocabulary — both carry a `recipient_type` picklist over the same principal
// kinds. The rename landed on `sys_sharing_rule` and was missed on
// `sys_record_share`, so for a month the es-ES bundle rendered one enum key two
// different ways in one file: `position` was "Puesto" in the rule object and
// "posición" in the share object, and `unit_and_subordinates` was "Unidad de
// negocio y subordinados" in one and "Rol y subordinados" — naming the
// pre-rename *role* concept — in the other. An admin switching between the two
// screens saw two different words for one thing.
//
// Nothing mechanical caught it: `check:i18n` compares bundle STRUCTURE against
// what the extractor emits and is green either way, and the generator's merge
// mode never rewrites an existing translated leaf (#8543), so a half-landed
// rename survives a green gate indefinitely.
//
// The invariant asserted here is the one that would have caught it, and it needs
// no per-string judgement: within one locale, an option key shared by more than
// one object must render identically everywhere it appears. That is a fact about
// self-consistency, not a translation-quality opinion, so it stays reviewable by
// someone who does not read the locale.

import { describe, it, expect } from 'vitest';
import { enObjects } from './en.objects.generated.js';
import { esESObjects } from './es-ES.objects.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';
import { arObjects } from './ar.objects.generated.js';
import { frObjects } from './fr.objects.generated.js';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { ruObjects } from './ru.objects.generated.js';
import { deObjects } from './de.objects.generated.js';
import { koObjects } from './ko.objects.generated.js';
import { zhCNObjects } from './zh-CN.objects.generated.js';
import { jaJPObjects } from './ja-JP.objects.generated.js';

const LOCALES: Array<[string, Record<string, unknown>]> = [
  ['en', enObjects as Record<string, unknown>],
  ['es-ES', esESObjects as Record<string, unknown>],
  ['zh-Hant', zhHantObjects as Record<string, unknown>],
  ['ar', arObjects as Record<string, unknown>],
  ['fr', frObjects as Record<string, unknown>],
  ['pt-BR', ptBRObjects as Record<string, unknown>],
  ['ru', ruObjects as Record<string, unknown>],
  ['de', deObjects as Record<string, unknown>],
  ['ko', koObjects as Record<string, unknown>],
  ['zh-CN', zhCNObjects as Record<string, unknown>],
  ['ja-JP', jaJPObjects as Record<string, unknown>],
];

/**
 * `field.optionKey` → the distinct renderings seen for it, each tagged with the
 * object it came from. Walks `<object>.fields.<field>.options.<key>` only, which
 * is where the picklist vocabulary lives.
 */
function optionRenderings(objs: Record<string, unknown>): Map<string, Map<string, string[]>> {
  const seen = new Map<string, Map<string, string[]>>();
  for (const [objName, obj] of Object.entries(objs)) {
    const fields = (obj as { fields?: Record<string, unknown> })?.fields;
    if (!fields || typeof fields !== 'object') continue;
    for (const [fieldName, field] of Object.entries(fields)) {
      const options = (field as { options?: Record<string, unknown> })?.options;
      if (!options || typeof options !== 'object') continue;
      for (const [optKey, value] of Object.entries(options)) {
        if (typeof value !== 'string') continue;
        const id = `${fieldName}.${optKey}`;
        const byValue = seen.get(id) ?? new Map<string, string[]>();
        byValue.set(value, [...(byValue.get(value) ?? []), objName]);
        seen.set(id, byValue);
      }
    }
  }
  return seen;
}

describe('ADR-0090 — shared recipient vocabulary renders consistently (#8735)', () => {
  for (const [locale, objs] of LOCALES) {
    it(`${locale}: an option key shared by several objects has one rendering`, () => {
      const conflicts: string[] = [];
      for (const [id, byValue] of optionRenderings(objs)) {
        if (byValue.size < 2) continue;
        const shown = [...byValue]
          .map(([value, owners]) => `${owners.join('+')}=${JSON.stringify(value)}`)
          .join('  vs  ');
        conflicts.push(`${id}: ${shown}`);
      }
      expect(
        conflicts,
        `${locale}: the same picklist option key renders differently across objects. ` +
          'Both sharing objects describe one recipient vocabulary, so a key that disagrees ' +
          'with itself means a rename landed on one object and was missed on the other ' +
          '(ADR-0090 renamed sys_role to sys_position). Pick the rendering the renamed ' +
          'concept actually uses and make both objects say it.',
      ).toEqual([]);
    });
  }
});

/**
 * Walks every leaf string in a translation object tree, calling `onLeaf` with
 * its dotted path and value. Shared by every stale-term check below so each
 * locale's rule differs only in its regex, not in how the tree is traversed.
 */
function walkLeaves(node: unknown, path: string, onLeaf: (path: string, value: string) => void): void {
  if (typeof node === 'string') {
    onLeaf(path, node);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    walkLeaves(v, path ? `${path}.${k}` : k, onLeaf);
  }
}

// The en bundle for this package contains no "role" at all — the concept is
// `position` throughout — so any surviving pre-rename term in a translated
// bundle is a missed ADR-0090 rename, not a legitimate word. One entry per
// locale that has a stale-term rule; a locale with none simply isn't listed
// (silence is not a pass — it means no rule has been written for it yet, not
// that the bundle was checked and found clean).
const STALE_ROLE_TERMS: Array<{
  locale: string;
  objects: Record<string, unknown>;
  pattern: RegExp;
  excludes: string;
}> = [
  {
    locale: 'es-ES',
    objects: esESObjects as Record<string, unknown>,
    // `\b` keeps this off `control` / `controlar`, which contain "rol" innocently.
    pattern: /\brol(es)?\b/i,
    excludes: '`control` / `controlar` (contain "rol" as an innocent substring)',
  },
  {
    locale: 'ja-JP',
    objects: jaJPObjects as Record<string, unknown>,
    // Plain `\b` does not bound katakana — JS `\w` only covers ASCII, so a
    // run of katakana has no word-character/non-word-character transition
    // for `\b` to anchor on, and `/\bロール\b/` silently matches nothing at
    // all (verified: it is false on a string that contains "ロール" in
    // plain sight). Exclude the two known compounds by lookahead instead:
    // `ロールアップ` (rollup) and `ロールバック` (rollback) are unrelated words
    // that merely contain the substring and must not be flagged.
    pattern: /ロール(?!アップ|バック)/,
    excludes: '`ロールアップ` (rollup) / `ロールバック` (rollback) (contain "ロール" as an innocent substring)',
  },
];

describe('ADR-0090 — no bundle still names the pre-rename "role" concept', () => {
  for (const { locale, objects, pattern, excludes } of STALE_ROLE_TERMS) {
    it(`${locale}: no leaf in the bundle still names the role concept`, () => {
      const offenders: string[] = [];
      walkLeaves(objects, '', (path, value) => {
        if (pattern.test(value)) offenders.push(`${path} = ${JSON.stringify(value)}`);
      });
      expect(
        offenders,
        `${locale} leaves still naming the pre-rename concept — the en bundle for this package ` +
          `contains no "role" anywhere, so every one of these is a missed ADR-0090 rename. ` +
          `Excluded on purpose: ${excludes}.`,
      ).toEqual([]);
    });
  }
});

// objectstack#46145 — the console shows a field's help on its column header, so
// the help of the pointer's id half names its sibling by label, never as
// `object_name`.
describe('the help of a shared record names the Object column by its label', () => {
  it.each(LOCALES)('%s', (_locale, objs) => {
    for (const object of ['sys_record_share', 'sys_share_link']) {
      const { fields } = objs[object] as { fields: Record<string, { label: string; help: string }> };
      expect(fields.record_id.help, object).toContain(fields.object_name.label);
      expect(fields.record_id.help, object).not.toContain('object_name');
    }
  });
});

// objectstack#47961 — the help of a choice names the choices as the form shows
// them: by label, and all of them.
describe('help names a choice by its label', () => {
  type Copy = { label: string; help: string; options?: Record<string, string> };
  const field = (objs: Record<string, unknown>, object: string, name: string): Copy =>
    (objs[object] as { fields: Record<string, Copy> }).fields[name]!;

  /** The two choices the console draws itself (`setupAccess.sharingRule` of `@object-ui/i18n`). */
  const RECORD_UNIT: Record<string, readonly [string, string]> = {
    en: ['Business unit on the record', 'Business unit on the record and subordinates'],
    'es-ES': ['Unidad de negocio del registro', 'Unidad de negocio del registro y subordinadas'],
    'zh-Hant': ['記錄上的業務單位', '記錄上的業務單位及下級'],
    ar: ['وحدة الأعمال في السجل', 'وحدة الأعمال في السجل والوحدات التابعة لها'],
    fr: ['Unité commerciale de l’enregistrement', 'Unité commerciale de l’enregistrement et subordonnées'],
    'pt-BR': ['Unidade de negócios do registro', 'Unidade de negócios do registro e subordinadas'],
    ru: ['Подразделение из записи', 'Подразделение из записи и подчинённые'],
    de: ['Geschäftsbereich im Datensatz', 'Geschäftsbereich im Datensatz und untergeordnete'],
    ko: ['레코드의 사업부', '레코드의 사업부 및 하위 사업부'],
    'zh-CN': ['记录上的业务单元', '记录上的业务单元及下级'],
    'ja-JP': ['レコード上のビジネスユニット', 'レコード上のビジネスユニットと下位階層'],
  };
  /** Each quoted piece of a text, in the quotes of any shipped language. */
  const quoted = (text: string): string[] =>
    [...text.matchAll(/"([^"]+)"|“([^”]+)”|„([^“]+)“|«\s*([^»]+?)\s*»|「([^」]+)」/g)].map((m) => m.slice(1).find(Boolean)!);

  it.each(LOCALES)('%s: the recipient type help names every choice of the form, and no other', (locale, objs) => {
    const { help, options } = field(objs, 'sys_sharing_rule', 'recipient_type');
    expect(quoted(help).sort()).toEqual([...Object.values(options!), ...RECORD_UNIT[locale]!].sort());
  });

  it.each(LOCALES)('%s: the recipient help names the record choice by its label', (_locale, objs) => {
    const { options } = field(objs, 'sys_sharing_rule', 'recipient_type');
    expect(quoted(field(objs, 'sys_sharing_rule', 'recipient_id').help)).toEqual([options!.field]);
  });

  it.each(LOCALES)('%s: the allowed addresses name their audience by its label', (_locale, objs) => {
    const { options } = field(objs, 'sys_share_link', 'audience');
    expect(quoted(field(objs, 'sys_share_link', 'email_allowlist').help)).toEqual([options!.email]);
    expect(field(objs, 'sys_record_share', 'source_id').help).not.toMatch(/source|manual\b/);
  });
});
