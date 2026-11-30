// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37909, ruling P3] Judge a validation rule's `message` — and each of its
 * `objects.OBJECT._validations.RULE.message` translations — as the ADR-0032 §3
 * `{{ }}` template it is, over the judged record.
 *
 * The roots are the spec's, `VALIDATION_RULE_MESSAGE_TEMPLATE_ROOTS`
 * (`@objectstack/spec/data`): `record`, the merged record the rule judged, and
 * `previous`, the stored row before an update. Three steps, the action copy
 * pass's two (`validate-action-copy-templates.ts`) and one that is the rule
 * message's own:
 *
 *  1. `closedScopeTemplateRefusal` (`@objectstack/spec/automation`, the one
 *     reading of the single-brace dialect) names a single-brace `{…}` or
 *     `${…}` token — with its `{{ }}` spelling where a bound root spells it —
 *     and a hole over a root the message does not bind. A message carrying
 *     neither goes on.
 *  2. It is compiled as the `template` it is (`validateExpression('template',
 *     …)`), which names a hole holding logic, an unknown formatter and an
 *     empty hole.
 *  3. Each hole over `record` or `previous` names one of the object's own
 *     fields, one segment deep: a bare root, a read through a field
 *     (`{{ record.account.name }}`) and — where the object's fields are known
 *     — a field the object does not declare would render a blank fragment,
 *     and each is named. An argument-less `currency` formatter is not refused
 *     here: the rule message formats in the organization's default currency.
 *
 * Every finding is an ERROR: `objectstack validate` and `compile` fail, and the
 * publish gate refuses an `object`, `object_extension` or `translation` write
 * carrying one. The message stays a string and the parse does not judge it, so
 * a stored rule or bundle keeps loading until its next save; the save is
 * judged.
 */

import { validateExpression } from '@objectstack/formula';
import { closedScopeTemplateRefusal } from '@objectstack/spec/automation';
import { VALIDATION_RULE_MESSAGE_TEMPLATE_ROOTS } from '@objectstack/spec/data';
import { nearestName } from './object-graph.js';
import type { ExprIssue } from './validate-expressions.js';

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** How a finding names an authored rule message. */
export const VALIDATION_MESSAGE_SLOT = "A validation rule's `message`";

/** How a finding names a translated rule message. */
export const VALIDATION_MESSAGE_TRANSLATION_SLOT = "A validation rule's translated `message`";

/** Every `{{ … }}` hole of a sentence — the template engine's `HOLE_RE`, its inner text as written. */
const HOLE = /\{\{([^}]*)\}\}/g;

/** A hole's path — the template engine's `PATH_ONLY_RE`; a hole that fails it is the compile step's to name. */
const HOLE_PATH = /^[\w$.[\]]+$/;

const ROOTS: ReadonlySet<string> = new Set(VALIDATION_RULE_MESSAGE_TEMPLATE_ROOTS);

/** A path's segments as the engine resolves them (`[i]` read as `.i`). */
function segmentsOf(path: string): string[] {
  return path.replace(/\[(\w+)\]/g, '.$1').split('.').filter((segment) => segment !== '');
}

/**
 * The refusal of each hole over `record` / `previous` that does not name one
 * of the object's own fields, one segment deep. `fields` is the object's field
 * names as served, or `undefined` when the object is not known here — then only
 * the depth is judged.
 */
function holeShapeRefusals(text: string, fields: readonly string[] | undefined, objectName: string | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(HOLE)) {
    const hole = m[0];
    if (seen.has(hole)) continue;
    seen.add(hole);
    const inner = m[1]!;
    const bar = inner.indexOf('|');
    const path = (bar === -1 ? inner : inner.slice(0, bar)).trim();
    if (!HOLE_PATH.test(path)) continue;
    const segments = segmentsOf(path);
    const root = segments[0];
    if (root === undefined || !ROOTS.has(root)) continue;
    if (segments.length === 1) {
      out.push(
        `\`${hole}\` names the whole \`${root}\`, which renders no sentence: name one of its fields, `
        + `\`{{ ${root}.FIELD }}\`.`,
      );
      continue;
    }
    if (segments.length > 2) {
      out.push(
        `\`${hole}\` reads through \`${segments[1]}\`, and a hole in a validation rule's message names one of the `
        + `object's own fields, one segment deep (\`{{ ${root}.${segments[1]} }}\`): compute the value into a field `
        + 'of the object and name that field.',
      );
      continue;
    }
    const field = segments[1]!;
    if (fields === undefined || fields.includes(field)) continue;
    const near = nearestName(field, fields);
    out.push(
      `\`${hole}\` names \`${field}\`, which object '${objectName ?? '?'}' does not declare, so the hole renders a `
      + `blank fragment: name one of its fields${near === undefined ? '' : ` (did you mean \`${root}.${near}\`?)`}.`,
    );
  }
  return out;
}

/** Where one judged sentence is reported. */
export interface RuleMessageSite {
  /** The human locator every finding opens with. */
  readonly where: string;
  /** The sentence's key path, absent when the authored collection has no index to spell. */
  readonly path?: string;
  /** How a refusal names the slot. */
  readonly slot: string;
  /** The object the rule runs on. */
  readonly objectName: string | undefined;
  /** The object's field names as served, or `undefined` when they are not known here. */
  readonly fields: readonly string[] | undefined;
}

/** Every finding one rule message (or one translation of it) draws, at `site`. */
export function ruleMessageTemplateIssues(text: unknown, site: RuleMessageSite): ExprIssue[] {
  if (typeof text !== 'string') return [];
  const issues: ExprIssue[] = [];
  const refuse = (message: string, source: string): void => {
    issues.push({ where: site.where, message, source, severity: 'error', ...(site.path ? { path: site.path } : {}) });
  };
  const refusal = closedScopeTemplateRefusal(text, { slot: site.slot, roots: VALIDATION_RULE_MESSAGE_TEMPLATE_ROOTS });
  if (refusal !== undefined) {
    refuse(refusal, text);
    return issues;
  }
  const compiled = validateExpression('template', text).errors;
  for (const e of compiled) refuse(e.message, e.source);
  if (compiled.length > 0) return issues;
  for (const message of holeShapeRefusals(text, site.fields, site.objectName)) refuse(`${site.slot}: ${message}`, text);
  return issues;
}

/**
 * Every message a rule carries, with the key suffix and the locator suffix it
 * is named at: the rule's own `message`, and each nested `conditional`
 * branch's (`then.message`, `otherwise.then.message`, …), at every depth.
 */
export function ruleMessages(rule: AnyRec): Array<{ key: string; label: string; text: unknown }> {
  const out: Array<{ key: string; label: string; text: unknown }> = [];
  const walk = (r: AnyRec, key: string, label: string): void => {
    out.push({ key: `${key}message`, label, text: r.message });
    for (const branch of ['then', 'otherwise'] as const) {
      const nested = r[branch];
      if (!isRec(nested)) continue;
      const name = typeof nested.name === 'string' ? nested.name : '?';
      walk(nested, `${key}${branch}.`, `${label}${branch} → '${name}' `);
    }
  };
  walk(rule, '', '');
  return out;
}

/** A bundle key as a config-path member: `.en`, or `["zh-CN"]` for a tag carrying `-`. */
function member(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`;
}

/** How {@link ruleMessageTranslationIssues} reads the stack. */
export interface RuleMessageTranslationOptions {
  /**
   * The runtime publish gate's `translation` write: `translations[0]` is the
   * written ITEM (one bundle entry plus its `locale`), not a bundle of locales.
   */
  readonly atSaveDoor: boolean;
  /** Field names by object, as served — an object it does not carry is judged on depth alone. */
  readonly fields: ReadonlyMap<string, readonly string[]>;
}

/**
 * Every finding the translated rule messages of `stack.translations` draw —
 * each `objects.OBJECT._validations.RULE.message`, judged as the authored
 * message is (see the module header).
 */
export function ruleMessageTranslationIssues(stack: AnyRec, options: RuleMessageTranslationOptions): ExprIssue[] {
  const issues: ExprIssue[] = [];
  const bundles = Array.isArray(stack.translations) ? stack.translations : [];
  bundles.forEach((bundle: unknown, bi: number) => {
    if (!isRec(bundle)) return;
    const entries: Array<[string, unknown, string]> = options.atSaveDoor
      ? (typeof bundle.locale === 'string' ? [[bundle.locale, bundle, `translations[${bi}]`]] : [])
      : Object.entries(bundle).map(([locale, data]) => [locale, data, `translations[${bi}]${member(locale)}`]);
    for (const [locale, data, base] of entries) {
      if (!isRec(data) || !isRec(data.objects)) continue;
      for (const [objectName, node] of Object.entries(data.objects)) {
        if (!isRec(node) || !isRec(node._validations)) continue;
        for (const [ruleName, entry] of Object.entries(node._validations)) {
          if (!isRec(entry)) continue;
          issues.push(...ruleMessageTemplateIssues(entry.message, {
            where: `locale "${locale}" · object "${objectName}" · validation "${ruleName}" message`,
            path: `${base}.objects${member(objectName)}._validations${member(ruleName)}.message`,
            slot: VALIDATION_MESSAGE_TRANSLATION_SLOT,
            objectName,
            fields: options.fields.get(objectName),
          }));
        }
      }
    }
  });
  return issues;
}

