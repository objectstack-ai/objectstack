// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A form that places an OBJECT-required field inside a section shown only to
 * some signed-in users is refused where it is written (ruling C on #39852),
 * and so is the same field behind its own form-field entry's `visibleWhen`
 * over the acting user (#40816 item 1: the same hazard one level down).
 *
 * ## The hazard
 *
 * The record save judges the object's field definitions and never reads a
 * form (ruled on #13252: a validator that consumes form metadata is rejected,
 * ADR-0113 "Not in scope"). A form section can carry a `visibleWhen`
 * predicate, and on a signed-in form route that predicate binds the acting
 * user (`current_user` and its ADR-0068 aliases). So a section gated on who
 * the user is, holding a field the object requires with no default,
 * gives every user the predicate hides it from a form they cannot create a
 * record with: the console skips the hidden section, the insert goes out
 * without the field, and the server refuses it naming a field that is not on
 * their screen. An edit through the form of a record that already holds the
 * value is not refused: an update may leave a required field alone
 * (ADR-0113 D1).
 *
 * ## Why the rule never decides whether the section hides
 *
 * Whether `current_user.role == 'manager'` is false for some user who can open
 * the form cannot be known while the form is written. The rule refuses the
 * COMBINATION instead: a required field under a predicate the object's own
 * field rule cannot restate. A predicate over the record (`record`,
 * `previous`, `parent`, a bare field) can be restated as the field's own
 * `requiredWhen`, which the server enforces, so it draws nothing here. A
 * predicate over the acting user cannot, so it is refused with four remedies:
 * move the field out of the gated section, drop the predicate, give the field
 * a value every submission carries, or stop the object requiring it.
 * `requiredWhen` is not offered: it cannot read the acting user, so a record
 * the condition matches is still refused for a user the section hides from.
 * Known over-refusals: a predicate true for everyone who can open the form,
 * and an identity name bound as a comprehension variable
 * (`record.lines.exists(user, …)`), which the root reader reports as a root.
 *
 * ## Which roots are fenced: the ones that bind on a form route
 *
 * {@link GATED_SECTION_ROOTS} is the identity set the console's form routes
 * publish (`buildExpressionScope` in `@object-ui/app-shell`: `current_user`,
 * `user`, `ctx.user`, `os.user`). The earlier Studio fence also listed
 * `features`, `app` and `page`. `features` is refused at parse on every
 * form-view predicate (`checkFormViewPredicateFeaturesRoot`), so it never
 * reaches this rule. `app` and `page` are not published on a form route, so a
 * predicate reading them faults and section visibility falls back to SHOWN:
 * nobody loses the section and no save is refused. Fencing them would refuse
 * a form every user can submit.
 *
 * ## The same gate on the member entry
 *
 * A section member written as `{ field, visibleWhen }` carries its own
 * predicate (`FormFieldSchema.visibleWhen`), which the console evaluates with
 * the same host scope as a section's, so an entry gated on the acting user
 * hides an object-required field exactly as a gated section does. It is
 * judged the same way: refused when its predicate reads a fenced root, and
 * such an entry does not count as placing the field somewhere nobody loses it.
 * A member of a section already gated on the user takes the section's
 * message, once. A record-rooted entry predicate draws nothing, as a
 * record-rooted section predicate does not.
 *
 * The roots are read by the parser (`collectCelRootIdentifiers`,
 * `@objectstack/formula`), never by a pattern. A predicate that does not parse
 * is the visibility-predicate family's verdict, not this rule's.
 *
 * ## What "required" means here
 *
 * The field is one the record save would refuse a write without:
 * `required: true`, no non-empty `defaultValue`, and no choice option marked
 * `default: true` (the write path falls back to both), and not `readonly`,
 * `system`, `formula`, `summary` or `autonumber`, which the save's required
 * check never reaches. A field the form fills itself (its `defaults`), or also
 * places in a section that is not gated on the user, is not refused. A
 * field resolves on the object as served, every `objectExtensions` field of
 * the same artifact folded in; a field two packages tie on is left unjudged.
 *
 * ## The spellings read
 *
 * `sections[]`, or the legacy `groups[]` alias when `sections` is absent (the
 * spec's fold; `os lint` hands the rule the unparsed stack); a `visibleWhen` as a bare CEL string or a `{ source }`
 * envelope whose `dialect`, when declared, is `cel`; a member as a field name
 * or a `{ field }` entry. A `{ group }` section takes its predicate from the
 * object's `fieldGroups`, not from the form, and is not read. A form whose
 * object or field does not resolve is left to the field-reference rules.
 *
 * ## Where it runs
 *
 * A stack-level authoring rule (`authoring-rules.ts`): `os validate`,
 * `os build` and `os lint` over the whole stack, and the runtime publish gate
 * on a `form` write, whose snapshot carries `objects` as context. An `object`
 * write's snapshot carries no forms, so making a field required under a
 * published form is caught by the CLI commands and by that form's next
 * publish. [ADR-0159 D9] Only `forms[]` items are read: from protocol 19 a
 * view holds lists only.
 */

import { collectCelRootIdentifiers } from '@objectstack/formula';

import { collectionEntries } from './collection-entries.js';
import { objectsAsServed, objectsWithoutTiedFields, recordsOf } from './object-graph.js';

export const FORM_REQUIRED_IN_GATED_SECTION = 'form-required-in-gated-section';

/**
 * The predicate roots that bind the acting user on a form route. See the
 * module note for why `features`, `app` and `page` are not here.
 */
export const GATED_SECTION_ROOTS: readonly string[] = ['current_user', 'user', 'ctx', 'os'];

const GATED = new Set(GATED_SECTION_ROOTS);

export interface RequiredInGatedSectionFinding {
  severity: 'error';
  /** Diagnostic rule id: always {@link FORM_REQUIRED_IN_GATED_SECTION}. */
  rule: string;
  /** Human-readable location, e.g. `form "lead.quick_create"`. */
  where: string;
  /** Config path of the member entry, e.g. `forms[0].sections[1].fields[2]`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** Field types nobody filling a form in gives a value to; the save computes or skips them. */
const COMPUTED_FIELD_TYPES: ReadonlySet<string> = new Set(['formula', 'summary', 'autonumber']);

/**
 * A record written without the field is refused: required, nothing fills it
 * in, and the record save's required check reaches it at all (it skips
 * `readonly` and `system` fields and the computed types).
 */
function isRequiredWithoutDefault(field: AnyRec): boolean {
  if (field.required !== true) return false;
  if (field.readonly === true || field.system === true) return false;
  if (typeof field.type === 'string' && COMPUTED_FIELD_TYPES.has(field.type)) return false;
  const d = field.defaultValue;
  if (d !== undefined && d !== null && d !== '') return false;
  return !recordsOf(field.options).some((o) => o.default === true);
}

/** The form's own `defaults` fills the field on create, hidden section or not. */
function formFills(form: AnyRec, name: string): boolean {
  const defaults = isRec(form.defaults) ? form.defaults : undefined;
  const v = defaults?.[name];
  return v !== undefined && v !== null && v !== '';
}

/**
 * object name → the names of its required-without-default fields, over the
 * objects as served (see the module note). An object that declares no field
 * keeps an empty set.
 */
function indexRequiredFields(stack: AnyRec): Map<string, Set<string>> {
  const idx = new Map<string, Set<string>>();
  const declared = recordsOf(stack.objects);
  const served = objectsWithoutTiedFields(objectsAsServed(stack));
  declared.forEach((obj, i) => {
    const name = strName(obj.name);
    if (!name) return;
    const required = new Set<string>();
    const declaresAny = recordsOf(obj.fields).some((field) => strName(field.name));
    for (const field of declaresAny ? recordsOf(served[i].fields) : []) {
      const fieldName = strName(field.name);
      if (fieldName && isRequiredWithoutDefault(field)) required.add(fieldName);
    }
    idx.set(name, required);
  });
  return idx;
}

/** A section's `visibleWhen` as CEL source, or `undefined` when it carries none. */
function predicateSource(v: unknown): string | undefined {
  let source: unknown = v;
  if (isRec(v)) {
    if (v.dialect !== undefined && v.dialect !== 'cel') return undefined;
    source = v.source;
  }
  if (typeof source !== 'string') return undefined;
  const trimmed = source.trim();
  return trimmed ? trimmed : undefined;
}

/** The fenced roots a predicate reads; empty when it reads none or does not parse. */
function gatedRoots(source: string): string[] {
  const res = collectCelRootIdentifiers(source);
  if (!res.ok) return [];
  return [...new Set(res.roots.filter((r) => GATED.has(r)))];
}

interface Gate {
  source: string;
  roots: string[];
}

/** A `visibleWhen` that reads a fenced root, or `null` when it reads none, is absent or does not parse. */
function gateOf(visibleWhen: unknown): Gate | null {
  const source = predicateSource(visibleWhen);
  const roots = source ? gatedRoots(source) : [];
  return source && roots.length > 0 ? { source, roots } : null;
}

/** A member entry's own gate: only a `{ field, visibleWhen }` entry carries one. */
function entryGateOf(entry: unknown): Gate | null {
  return isRec(entry) ? gateOf(entry.visibleWhen) : null;
}

/** A section member is a bare field name or `{ field, … }`. */
function fieldNameOf(entry: unknown): string | undefined {
  if (typeof entry === 'string') return strName(entry);
  return isRec(entry) ? strName(entry.field) : undefined;
}

/**
 * Refuse every object-required field inside a section, or behind a member
 * entry, gated on the acting user. Empty = clean.
 */
export function validateRequiredInGatedSections(stack: AnyRec): RequiredInGatedSectionFinding[] {
  const findings: RequiredInGatedSectionFinding[] = [];
  const requiredByObject = indexRequiredFields(stack);

  for (const { rec: form, path: formPath } of collectionEntries(stack.forms, 'forms')) {
    const formName = strName(form.name) ?? formPath;
    const objectName = strName(form.object);
    const required = objectName ? requiredByObject.get(objectName) : undefined;
    if (!required || required.size === 0) continue;
    // `sections` wins when present, an empty array included: the spec's own
    // fold of the legacy `groups` alias (`os lint` hands the unparsed stack).
    const bucket = form.sections !== undefined ? 'sections' : 'groups';
    const sections = Array.isArray(form[bucket]) ? (form[bucket] as unknown[]) : [];
    const gatedBy = sections.map((section) => (isRec(section) ? gateOf(section.visibleWhen) : null));
    // A field the form also places, ungated, in a section nobody loses can be filled there.
    const shownSomewhere = new Set<string>();
    sections.forEach((section, s) => {
      if (gatedBy[s] || !isRec(section) || !Array.isArray(section.fields)) return;
      for (const entry of section.fields as unknown[]) {
        const name = fieldNameOf(entry);
        if (name && !entryGateOf(entry)) shownSomewhere.add(name);
      }
    });
    for (let s = 0; s < sections.length; s++) {
      const section = sections[s];
      const sectionGate = gatedBy[s];
      if (!isRec(section) || !Array.isArray(section.fields)) continue;
      const sectionName = strName(section.label) ?? strName(section.name) ?? `#${s + 1}`;
      const seen = new Set<string>();
      (section.fields as unknown[]).forEach((entry, f) => {
        const name = fieldNameOf(entry);
        if (!name || seen.has(name) || !required.has(name)) return;
        // The section's gate wins: a member of a gated section is named once, for the section.
        const gate = sectionGate ?? entryGateOf(entry);
        if (!gate) return;
        seen.add(name);
        if (shownSomewhere.has(name) || formFills(form, name)) return;
        const rootList = gate.roots.map((r) => `\`${r}\``).join(', ');
        const shownOnlyWhen = sectionGate
          ? `section "${sectionName}" is shown only when \`${gate.source}\` holds`
          : `its entry in section "${sectionName}" is shown only when \`${gate.source}\` holds`;
        const firstRemedies = sectionGate
          ? `move "${name}" to a section with no predicate on the user; drop the section's visibleWhen`
          : `drop the entry's visibleWhen`;
        findings.push({
          severity: 'error',
          rule: FORM_REQUIRED_IN_GATED_SECTION,
          where: `form "${formName}"`,
          path: `${formPath}.${bucket}[${s}].fields[${f}]`,
          message:
            `${formName}: "${name}" is required on object "${objectName}" with no default, but ${shownOnlyWhen}, ` +
            `which reads the acting user (${rootList}): a signed-in user it is false for cannot create a record with this form.`,
          hint:
            `Choose one: ${firstRemedies} ` +
            `(to withhold the data from some users, declare field-level security on a permission set); ` +
            `give it a value every submission carries (a \`defaultValue\` on the field, or an entry in the ` +
            `form's \`defaults\`); or remove \`required\` from the field on object "${objectName}".`,
        });
      });
    }
  }

  return findings;
}
