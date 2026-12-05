// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time lint for `autonumber` field formats. An `autonumberFormat` may
 * interpolate other fields of the same record (`{plan_no}{000}`,
 * `{section}{island_zone}{000}`). That field value forms the counter SCOPE, so
 * if it is missing at create time the record number silently collapses into the
 * wrong scope — and the runtime now throws rather than emit a wrong number
 * (see sql-driver / engine `missingFieldValues`). This lint catches the two
 * ways an author (very often an AI generating templates) gets that wrong,
 * BEFORE it ships:
 *
 *   - ERROR: `{field}` names a field that does not exist on the object — the
 *     generation will always throw. This is broken, so it fails the build.
 *   - WARNING: `{field}` names an OPTIONAL field — generation throws on any
 *     record left blank. The robust shape marks the referenced field
 *     `required: true` (mirroring ERPNext/Odoo, where a field that drives the
 *     naming series must be mandatory). Advisory; does not fail the build.
 *
 * A self-reference (`{self}` on the autonumber field itself) is always an
 * ERROR — the value does not exist yet when the format renders.
 *
 * The format checked is the one the runtime mints with, answered by
 * `resolveAutonumberFormat` — the resolver the engine and the SQL driver call —
 * never by a precedence rule kept here. A local copy already disagreed with it
 * once: it took `autonumberFormat: ''` as declared, checked nothing, and passed
 * a `format` shorthand the runtime then rendered and threw on. A field that
 * declares neither key is checked against the contract default, which is what
 * it mints with.
 *
 * [#30608] Each object is read as SERVED (`objectsAsServed`, the package's one
 * fold): the engine mints against the registry's merged object, so a format
 * may interpolate a field an `objectExtensions` entry of the same artifact
 * adds, an autonumber field an extension adds is minted and so checked, and an
 * owner's field an extension re-declares is read on the extension's
 * definition, which replaces the owner's whole (the registry's
 * `mergeObjectDefinitions`): an autonumber re-declared as `text` mints
 * nothing, and a referenced field re-declared without `required` is optional.
 * Whether a field is an autonumber, its format and whether it is required are
 * its definition, so a field two packages tie on is never walked as an
 * autonumber, and a format naming one is reported neither unknown (the name is
 * served) nor optional (which definition wins is registration order). An
 * object that declares no field (an introspected schema) is skipped, extended
 * or not: its other columns are not visible here, so a format naming one would
 * read as unknown.
 */

import { parseAutonumberFormat, referencedFields, resolveAutonumberFormat } from '@objectstack/spec/data';
import { objectsAsServed, objectsWithoutTiedFields, recordsOf } from './object-graph.js';
import type { UserTextParams } from './finding-user-text.js';

export interface AutonumberLintFinding {
  where: string;
  message: string;
  hint: string;
  rule: string;
  severity: 'error' | 'warning';
  /**
   * The names the finding's user sentence interpolates
   * (`lint-autonumber-formats.user-text.ts`), set on the two advisory ids the
   * object publish door returns. The errors carry none.
   */
  userTextParams?: UserTextParams;
}

type AnyRec = Record<string, unknown>;

export const AUTONUMBER_UNKNOWN_FIELD = 'autonumber-references-unknown-field';
export const AUTONUMBER_OPTIONAL_FIELD = 'autonumber-references-optional-field';
export const AUTONUMBER_SELF_REFERENCE = 'autonumber-references-self';
export const AUTONUMBER_LITERAL_TOKEN = 'autonumber-unrecognized-token';

/**
 * The name a USER sentence shows for an object or field
 * (`lint-autonumber-formats.user-text.ts`): its stored `label` when that is a
 * non-blank string, else `fallback`, the API name. Only `userTextParams` read
 * it; `where`, `message` and `hint` keep the API names (ruling of record on
 * analysis 7397883558, option B).
 */
function userTextName(doc: unknown, fallback: string): string {
  const label = doc && typeof doc === 'object' ? (doc as AnyRec).label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

/**
 * Lint every `autonumber` field's format for unresolvable / fragile `{field}`
 * interpolation. Returns a (possibly empty) list of findings; never throws.
 */
export function lintAutonumberFormats(stack: AnyRec): AutonumberLintFinding[] {
  const findings: AutonumberLintFinding[] = [];
  const declared = recordsOf(stack.objects);
  const servedFold = objectsAsServed(stack);
  const served = objectsWithoutTiedFields(servedFold);
  declared.forEach((obj, i) => {
    const objectName = typeof obj.name === 'string' ? obj.name : '(unnamed object)';
    // [#30608] Skipped when it declares no field, extended or not (module note).
    if (!recordsOf(obj.fields).some((f) => typeof f.name === 'string')) return;
    const fields = recordsOf(served[i].fields);
    const tiedKeys = typeof obj.name === 'string' ? servedFold.tied.get(obj.name) : undefined;
    // name → required?, for schema-aware reference checks. `null` is a field
    // two packages tie on: served, of no stated definition.
    const fieldMeta = new Map<string, { required: boolean } | null>();
    for (const f of fields) {
      if (typeof f.name === 'string') fieldMeta.set(f.name, { required: f.required === true });
    }
    for (const key of tiedKeys ?? []) fieldMeta.set(key, null);
    const objectShown = userTextName(served[i], objectName);
    const fieldShown = (fieldName: string): string =>
      userTextName(fields.find((f) => f.name === fieldName), fieldName);

    for (const f of fields) {
      if (f.type !== 'autonumber') continue;
      const name = typeof f.name === 'string' ? f.name : '(unnamed field)';
      const fmt = resolveAutonumberFormat(f);
      const tokens = parseAutonumberFormat(fmt);
      const refs = referencedFields(tokens);
      const where = `object '${objectName}' · field '${name}' (autonumber "${fmt}")`;

      // An unrecognized `{...}` group is kept as literal text by the parser, so
      // it ships VERBATIM in the record number. This catches case/spacing/typo
      // mistakes the field-reference checks miss — date tokens are exact
      // (`{YYYY}`, not `{yyyy}` or `{ YYYY }`), and only one `{0..0}` slot counts.
      for (const t of tokens) {
        if (t.kind !== 'literal') continue;
        const braced = t.text.match(/\{[^{}]*\}/g);
        if (!braced) continue;
        for (const tok of braced) {
          const body = tok.slice(1, -1);
          const isExtraSeq = /^0+$/.test(body);
          findings.push({
            where,
            message: isExtraSeq
              ? `format has a second sequence slot \`${tok}\` — only the first \`{0..0}\` counts; this one renders literally as "${tok}".`
              : `format has an unrecognized token \`${tok}\` — it is not a counter/date/{field} token, so it renders literally as "${tok}" in every record number.`,
            hint: isExtraSeq
              ? `Use a single \`{0000}\` slot; fold any second number into a literal or a {field} token.`
              : `Date tokens are case-sensitive and exact: {YYYY} {YY} {MM} {DD} {YYYYMMDD} (no spaces/punctuation inside). For a field value use {field_name}.`,
            rule: AUTONUMBER_LITERAL_TOKEN,
            severity: 'warning',
            userTextParams: {
              object: objectShown,
              field: userTextName(f, name),
              token: tok,
              kind: isExtraSeq ? 'second-counter' : 'unknown-token',
            },
          });
        }
      }
      for (const ref of refs) {
        if (ref === name) {
          findings.push({
            where,
            message: `format interpolates \`{${ref}}\` — its own value, which does not exist yet when the number is generated.`,
            hint: `Reference a DIFFERENT field that is set before create (e.g. \`{plan_no}{000}\`), or drop the token.`,
            rule: AUTONUMBER_SELF_REFERENCE,
            severity: 'error',
          });
          continue;
        }
        const meta = fieldMeta.get(ref);
        if (meta === null) continue;
        if (!meta) {
          findings.push({
            where,
            message: `format interpolates \`{${ref}}\`, but object '${objectName}' has no field named '${ref}' — generation will always throw.`,
            hint: `Reference an existing field, or remove the \`{${ref}}\` token from the format.`,
            rule: AUTONUMBER_UNKNOWN_FIELD,
            severity: 'error',
          });
        } else if (!meta.required) {
          findings.push({
            where,
            message: `format interpolates \`{${ref}}\`, but '${ref}' is optional — any record left blank fails autonumber generation at create time.`,
            hint: `Mark '${ref}' as \`required: true\` so it is always set before the record number is rendered.`,
            rule: AUTONUMBER_OPTIONAL_FIELD,
            severity: 'warning',
            userTextParams: { object: objectShown, field: userTextName(f, name), ref: fieldShown(ref) },
          });
        }
      }
    }
  });
  return findings;
}
