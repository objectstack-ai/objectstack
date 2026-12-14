// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#22161] The long-form rule explanations `os explain <rule-id>` prints. The
// module is published as its own entry and imports nothing (see its header),
// so the two facts it spells as literals — which rule each entry explains and
// the scan roots `field-no-consumers` reads — are held to the rules here.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { UNCONSUMED_WIDGET_OPTION } from '@objectstack/sdui-parser';
import {
  CUSTOMIZATION_NAMESPACE_SUFFIX,
  FUNCTIONAL_COMPLETENESS_RULES,
  MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH,
} from '@objectstack/spec/kernel';
import { FieldSchema } from '@objectstack/spec/data';

import * as indexBarrel from './index.js';
import { RULE_EXPLANATIONS, explainRule } from './rule-explanations.js';
import { CARRIER_ROOTS, CONSUMER_ROOTS, FIELD_NO_CONSUMERS } from './validate-field-consumers.js';
import { FORM_REQUIRED_IN_GATED_SECTION, GATED_SECTION_ROOTS } from './validate-required-in-gated-section.js';
import { NAMESPACE_NO_CUSTOMIZATION_PAIR } from './validate-customization-namespace.js';
import { DIMENSION_VIRTUAL_FIELD_REFUSED } from './validate-dataset-measure-aggregates.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Every rule id constant the root barrel exports, by value, plus the ids of the
 * functional-completeness predicate: those rules live in `@objectstack/spec/kernel`
 * and `validate-functional-completeness.ts` forwards their findings unchanged.
 * The same holds for `@objectstack/sdui-parser`'s widget-option check, whose
 * code `validate-dashboard-widget-options.ts` forwards unchanged.
 */
function exportedRuleIds(): Set<string> {
  const ids = new Set<string>([...FUNCTIONAL_COMPLETENESS_RULES, UNCONSUMED_WIDGET_OPTION]);
  for (const [name, value] of Object.entries(indexBarrel)) {
    if (/^[A-Z][A-Z0-9_]*$/.test(name) && typeof value === 'string') ids.add(value);
  }
  return ids;
}

/**
 * The rule ids `@objectstack/cli` produces that this table explains. The CLI
 * depends on this package, so their constants cannot be imported here; the
 * CLI's `test/explain-rule-id.test.ts` fires each one from its producer and
 * holds it to its entry. Exact: a key that is neither one of these nor an
 * exported rule id fails below, and so does a listed id with no entry.
 */
const CLI_PRODUCED_RULE_IDS: readonly string[] = [
  'hook-body/not-lowerable',
  'hook-body/bundled-fallback',
  'hook-body/unparseable',
  'hook-body/extraction-failed',
  'docs/uncollected-directory',
  'docs/duplicate-name',
  'docs/nav-target',
  'docs/frontmatter-tags',
  'picklist-reference-unverified',
];

describe('rule explanations (#22161)', () => {
  it('every entry explains a rule id a rule file exports, under its own key', () => {
    const ids = exportedRuleIds();
    expect(Object.keys(RULE_EXPLANATIONS).length).toBeGreaterThan(0);
    for (const [key, entry] of Object.entries(RULE_EXPLANATIONS)) {
      expect(entry.rule, `entry under "${key}"`).toBe(key);
      if (CLI_PRODUCED_RULE_IDS.includes(key)) continue;
      expect(ids.has(key), `"${key}" is not an exported rule id constant`).toBe(true);
    }
  });

  it('the entries for CLI-produced ids are exactly the declared list, and none is a rule id here', () => {
    const ids = exportedRuleIds();
    const outside = Object.keys(RULE_EXPLANATIONS).filter((key) => !ids.has(key));
    expect([...outside].sort()).toEqual([...CLI_PRODUCED_RULE_IDS].sort());
    expect(CLI_PRODUCED_RULE_IDS.filter((id) => ids.has(id))).toEqual([]);
  });

  it('each entry completes the rule-line pointer and carries real text', () => {
    for (const entry of Object.values(RULE_EXPLANATIONS)) {
      // `covers` finishes "`os explain <id>` for …" on one terminal line.
      expect(entry.covers.length).toBeGreaterThan(0);
      expect(entry.covers.length).toBeLessThanOrEqual(60);
      expect(entry.covers).not.toMatch(/[.\n]/);
      expect(entry.paragraphs.length).toBeGreaterThan(0);
      for (const p of entry.paragraphs) {
        expect(p.trim().length).toBeGreaterThan(0);
        expect(p).not.toContain('\n');
        // An author is shown this text: the lesson goes in, a tracker number does not.
        expect(p).not.toMatch(/#\d+/);
      }
    }
  });

  it('the field-no-consumers roots paragraph lists exactly the roots the rule scans', () => {
    const text = explainRule(FIELD_NO_CONSUMERS)!.paragraphs.join('\n');
    expect(text).toContain(
      `Roots scanned: ${CONSUMER_ROOTS.join(', ')} (consumers) · ${CARRIER_ROOTS.join(', ')} (carriers).`,
    );
  });

  it('the form-required-in-gated-section text lists exactly the roots the rule fences', () => {
    const text = explainRule(FORM_REQUIRED_IN_GATED_SECTION)!.paragraphs.join('\n');
    expect(text).toContain(`Roots fenced: ${GATED_SECTION_ROOTS.join(', ')}.`);
  });

  // [#28473] The module imports nothing, so the pairing rule's numbers and
  // suffix are written out in the text; held here to the spec constants.
  it('the namespace-no-customization-pair text states the pairing rule\'s own limit and suffix', () => {
    const text = explainRule(NAMESPACE_NO_CUSTOMIZATION_PAIR)!.paragraphs.join('\n');
    const suffix = CUSTOMIZATION_NAMESPACE_SUFFIX;
    const max = MAX_CUSTOMIZATION_BASE_NAMESPACE_LENGTH;
    expect(text).toContain(
      `A manifest namespace is at most ${max + suffix.length} characters and \`${suffix}\` takes ${suffix.length}, ` +
        `so a namespace of ${max + 1} characters or more has no pair namespace`,
    );
    expect(text).toContain(`to ${max} characters or fewer`);
  });

  // The module imports nothing, so the formula return types the stored copy
  // may take are written out in the text; held here to the spec's own enum,
  // so a return type the spec adds cannot be missing from the prescription.
  it('the dimension-virtual-field-refused prescription names every formula return type', () => {
    const text = explainRule(DIMENSION_VIRTUAL_FIELD_REFUSED)!.paragraphs.join('\n');
    const listed = /of the formula's `returnType` \(([^)]*)\)/.exec(text)?.[1];
    expect(listed).toBeDefined();
    const named = [...listed!.matchAll(/`([a-z_]+)`/g)].map((m) => m[1]).sort();
    const members = (FieldSchema.shape.returnType.unwrap().options as readonly string[]).slice().sort();
    expect(named).toEqual(members);
  });

  it('explainRule is an exact-id lookup: no prefix, case or prototype match', () => {
    expect(explainRule(FIELD_NO_CONSUMERS)?.rule).toBe(FIELD_NO_CONSUMERS);
    expect(explainRule('field-no-consumer')).toBeUndefined();
    expect(explainRule('FIELD-NO-CONSUMERS')).toBeUndefined();
    expect(explainRule('toString')).toBeUndefined();
    expect(explainRule('__proto__')).toBeUndefined();
  });

  it('the root barrel re-exports the same table', () => {
    expect(indexBarrel.RULE_EXPLANATIONS).toBe(RULE_EXPLANATIONS);
    expect(indexBarrel.explainRule).toBe(explainRule);
  });

  it('the module imports nothing but its family files, so its published entry stays free of the rule engine', () => {
    // Every import statement of a file, as [type-only, specifier]; a line that
    // opens an import the pattern cannot read fails the count check below.
    const importsOf = (source: string): Array<[boolean, string]> => {
      const found = [...source.matchAll(/^\s*import\s+(type\s+)?\{[^}]*\}\s*from\s*'([^']+)';/gm)]
        .map((m): [boolean, string] => [m[1] !== undefined, m[2]!]);
      expect(found.length).toBe(source.match(/^\s*import\s/gm)?.length ?? 0);
      return found;
    };
    const index = readFileSync(join(HERE, 'rule-explanations.ts'), 'utf8');
    expect(index).not.toMatch(/^\s*export\s[^\n]*\sfrom\s/m);
    const families = importsOf(index).map(([typeOnly, spec]) => {
      expect(typeOnly, spec).toBe(false);
      expect(spec).toMatch(/^\.\/rule-explanations\/[a-z0-9-]+\.js$/);
      return spec.slice('./rule-explanations/'.length);
    });
    expect(families.length).toBeGreaterThan(0);
    // Each family file reached from the index, and each sibling it reaches.
    const seen = new Set<string>();
    const queue = [...families];
    while (queue.length > 0) {
      const file = queue.shift()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const source = readFileSync(join(HERE, 'rule-explanations', file.replace(/\.js$/, '.ts')), 'utf8');
      expect(source, file).not.toMatch(/^\s*export\s[^\n]*\sfrom\s/m);
      for (const [typeOnly, spec] of importsOf(source)) {
        if (spec === '../rule-explanations.js') {
          expect(typeOnly, `${file} imports the index as a value`).toBe(true);
          continue;
        }
        expect(spec, `${file} imports outside its family directory`).toMatch(/^\.\/[a-z0-9-]+\.js$/);
        queue.push(spec.slice(2));
      }
    }
  });
});
