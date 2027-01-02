// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A form open to anonymous intake that declares a file field is refused
 * (ruling C on #25572: a guest form takes no attachment, and there is no guest
 * upload door).
 *
 * A form is open to anonymous intake when its `sharing` declares
 * `enabled: true`, `allowAnonymous: true` and a `publicLink`. That reading is
 * ONE rule, `anonymousFormIntakeSlug` (`@objectstack/spec/ui`), the same
 * function both anonymous doors (`GET /forms/:slug`,
 * `POST /forms/:slug/submit`) admit a form by, so this rule judges exactly the
 * forms a visitor can reach and no other.
 *
 * Such a form collects the fields its sections declare: a section field entry
 * is a bare field name or `{ field }`, and both doors read the same two
 * spellings. When one of them is a field whose type is in
 * `FILE_REFERENCE_TYPES` (`@objectstack/spec/data`: `image`, `file`, `avatar`,
 * `video`, `audio`), the form declares a field no visitor can fill: a file
 * field's value is a `sys_file` id, an anonymous caller has no upload route to
 * mint one, and the submit door refuses the value. Declared but impossible, so
 * it is refused where it is written, naming the field.
 *
 * The prescription is the route the ruling chose: the visitor registers and
 * signs in, then fills a form that collects the file. Never a guest upload.
 *
 * ## A section that names a field group (#48067)
 *
 * The same forms are judged for a second thing: a section that writes `group`
 * in place of `fields` is refused ({@link PUBLIC_FORM_SECTION_GROUP}). Both
 * anonymous doors read `sections[].fields` only, so such a section is served
 * empty and the submit drops what the group holds; with a required field in
 * the group, no visitor can send the form. The doors do not resolve the group
 * on purpose: what a stranger may fill in stays written out in the form, and a
 * field added to the object's group later does not open by itself. The hint
 * lists the group's fields a visitor can fill, to copy. This one needs no
 * object, so a form whose object does not resolve is refused too, without the
 * list.
 *
 * ## Where it runs
 *
 * A field's type lives on the object and the `sharing` on the form, so the
 * rule needs both. It is a stack-level authoring rule (`authoring-rules.ts`):
 * `os validate`, `os build` and `os lint` run it over the whole stack, and the
 * runtime publish gate runs it on a `form` write, whose snapshot carries the
 * `objects` collection as resolution context (`runtime-gate.ts`). An `object`
 * write's snapshot carries no forms, so changing a field's type under a
 * published public form is caught by the CLI commands and by that form's next
 * publish, not by the object's own write.
 *
 * [ADR-0159 D9] The forms judged are the `forms[]` items: from protocol 19 a
 * form is its own item and a view holds lists only, so no form is read out of
 * a `views[]` entry.
 *
 * Both section spellings are read, `sections` and the legacy `groups` alias
 * (folded onto `sections` at parse), because `os lint` hands this rule the
 * unparsed stack. A form whose bound object, or whose field, does not resolve
 * in the stack is not judged here: the field-reference rules own that answer.
 * A field resolves on the object as served, every `objectExtensions` field of
 * the same artifact folded in ({@link indexFieldTypes}).
 */

import { COMPUTED_VALUE_TYPES, deriveFieldGroupLayout, FILE_REFERENCE_TYPES } from '@objectstack/spec/data';
import { isPublicFormServedField } from '@objectstack/spec/security';
import { anonymousFormIntakeSlug } from '@objectstack/spec/ui';

import { collectionEntries } from './collection-entries.js';
import { objectsAsServed, objectsWithoutTiedFields, recordsOf, servedFieldGroupsByObject } from './object-graph.js';

export const PUBLIC_FORM_FILE_FIELD = 'public-form-file-field';
/** [#48067] A section of a form open to anonymous intake names a field group instead of listing its fields. */
export const PUBLIC_FORM_SECTION_GROUP = 'public-form-section-group';

export interface PublicFormFileFieldFinding {
  severity: 'error';
  /** Diagnostic rule id: {@link PUBLIC_FORM_FILE_FIELD} or {@link PUBLIC_FORM_SECTION_GROUP}. */
  rule: string;
  /** Human-readable location, e.g. `form "supplier.apply"`. */
  where: string;
  /** Config path of the section field entry, e.g. `forms[0].sections[1].fields[2]`, or of the section's `group`. */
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

/**
 * object name → field name → type. Reads the map and the list shapes of
 * `fields`.
 *
 * [#30608] Over the objects as SERVED (`objectsAsServed`, the package's one
 * fold): the anonymous doors serve the merged object, so a file field an
 * `objectExtensions` entry of the same artifact adds is a field the public form
 * collects, and an owner's field an extension re-declares is judged on the
 * extension's type, which replaces the owner's definition whole (the
 * registry's `mergeObjectDefinitions`). The type is the field's definition, so
 * a field two packages tie on is left out (`objectsWithoutTiedFields`) and goes
 * unjudged: which definition wins is registration order. An object that
 * declares no field keeps its empty map, extended or not, as the write and
 * readonly rules keep such an object (an introspected schema) unjudged.
 */
function indexFieldTypes(stack: AnyRec): Map<string, Map<string, string>> {
  const idx = new Map<string, Map<string, string>>();
  const declared = recordsOf(stack.objects);
  const served = objectsWithoutTiedFields(objectsAsServed(stack));
  declared.forEach((obj, i) => {
    const name = strName(obj.name);
    if (!name) return;
    const types = new Map<string, string>();
    const declaresAny = recordsOf(obj.fields).some((field) => strName(field.name));
    for (const field of declaresAny ? recordsOf(served[i].fields) : []) {
      const fieldName = strName(field.name);
      const type = strName(field.type);
      if (fieldName && type) types.set(fieldName, type);
    }
    idx.set(name, types);
  });
  return idx;
}

/** A section field entry is a bare field name or `{ field, … }`. */
function fieldNameOf(entry: unknown): string | undefined {
  if (typeof entry === 'string') return strName(entry);
  return isRec(entry) ? strName(entry.field) : undefined;
}

/**
 * Whether a visitor can fill the field in: not one the public form route strips
 * (`isPublicFormServedField`), not a file field, which this rule refuses, and
 * not one whose value no writer supplies (computed, read-only, system). Studio's
 * public form editor offers by the same reading (`isFillableField`).
 */
function isCollectable(name: string, field: AnyRec): boolean {
  if (field.readonly === true || field.system === true) return false;
  const type = strName(field.type);
  if (type && (COMPUTED_VALUE_TYPES.has(type) || FILE_REFERENCE_TYPES.has(type))) return false;
  return isPublicFormServedField(name, field);
}

/**
 * object name → group key → the group's fields a visitor can fill in
 * ({@link isCollectable}), in display order: the members
 * `deriveFieldGroupLayout` gives the group on the object as served, which
 * leaves hidden fields out.
 */
function collectableFieldsByGroup(stack: AnyRec): Map<string, Map<string, string[]>> {
  const out = new Map<string, Map<string, string[]>>();
  const groups = servedFieldGroupsByObject(stack);
  for (const obj of objectsAsServed(stack).objects) {
    const name = strName(obj.name);
    if (!name || out.has(name)) continue;
    const fields: Record<string, AnyRec> = {};
    for (const field of recordsOf(obj.fields)) {
      const fieldName = strName(field.name);
      if (fieldName) fields[fieldName] = field;
    }
    const byGroup = new Map<string, string[]>();
    for (const section of deriveFieldGroupLayout({ fieldGroups: groups.get(name), fields }) ?? []) {
      if (section.key === undefined) continue;
      byGroup.set(section.key, section.fields.filter((fieldName) => isCollectable(fieldName, fields[fieldName])));
    }
    out.set(name, byGroup);
  }
  return out;
}

/** What to write in place of `group`: the group's own fields where the stack tells them. */
function sectionGroupHint(group: string, objectName: string | undefined, fields: string[] | undefined): string {
  if (!fields) {
    return `Replace \`group: '${group}'\` with \`fields: [...]\`, one entry for each field a visitor may fill in.`;
  }
  if (fields.length === 0) {
    return `No field of group "${group}" on object "${objectName}" can be filled in by a visitor. Remove this section.`;
  }
  return (
    `Replace \`group: '${group}'\` with \`fields: [${fields.map((name) => `'${name}'`).join(', ')}]\`, and take out ` +
    `any field a visitor should not fill in. Give the section its own \`label\`: the group's is not used.`
  );
}

/** Refuse every file-typed field and every section group a form open to anonymous intake declares. Empty = clean. */
export function validatePublicFormFileFields(stack: AnyRec): PublicFormFileFieldFinding[] {
  const findings: PublicFormFileFieldFinding[] = [];
  const fieldTypes = indexFieldTypes(stack);
  let fieldsByGroup: Map<string, Map<string, string[]>> | undefined;

  // [ADR-0159 D9] Every `form` item open to anonymous intake, judged at the
  // form's own root.
  for (const { rec: form, path: formPath } of collectionEntries(stack.forms, 'forms')) {
    const formName = strName(form.name) ?? formPath;
    const slug = anonymousFormIntakeSlug(form.sharing);
    const objectName = strName(form.object);
    if (slug === null) continue;
    const types = objectName ? fieldTypes.get(objectName) : undefined;
    for (const bucket of ['sections', 'groups'] as const) {
      const sections = Array.isArray(form[bucket]) ? (form[bucket] as unknown[]) : [];
      for (let s = 0; s < sections.length; s++) {
        const section = sections[s];
        const group = isRec(section) ? strName(section.group) : undefined;
        if (group) {
          fieldsByGroup ??= collectableFieldsByGroup(stack);
          findings.push({
            severity: 'error',
            rule: PUBLIC_FORM_SECTION_GROUP,
            where: `form "${formName}"`,
            path: `${formPath}.${bucket}[${s}].group`,
            message:
              `${formName}: the form is open to anonymous intake (its sharing publishes /forms/${slug} with ` +
              `allowAnonymous: true) and section ${s + 1} names the field group "${group}". A public form lists its ` +
              `fields one by one: a section that names a group is served empty, and a required field in the group ` +
              `then stops every visitor from sending the form.`,
            hint: sectionGroupHint(group, objectName, objectName ? fieldsByGroup.get(objectName)?.get(group) : undefined),
          });
        }
        const entries = isRec(section) && Array.isArray(section.fields) ? (section.fields as unknown[]) : [];
        for (let f = 0; f < entries.length; f++) {
          const fieldName = fieldNameOf(entries[f]);
          const type = fieldName ? types?.get(fieldName) : undefined;
          if (!fieldName || !type || !FILE_REFERENCE_TYPES.has(type)) continue;
          findings.push({
            severity: 'error',
            rule: PUBLIC_FORM_FILE_FIELD,
            where: `form "${formName}"`,
            path: `${formPath}.${bucket}[${s}].fields[${f}]`,
            message:
              `${formName}: the form is open to anonymous intake (its sharing publishes /forms/${slug} with ` +
              `allowAnonymous: true) and declares "${fieldName}", a ${type} field on object "${objectName}". A ` +
              `public form takes no attachment: an anonymous visitor has no upload door, so this field can never be filled.`,
            hint:
              `Take "${fieldName}" off this public form. To collect a file from a visitor, have them register and ` +
              `sign in, then fill a form that is not open to anonymous intake and declares "${fieldName}".`,
          });
        }
      }
    }
  }

  return findings;
}
