// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time semantic-role diagnostics (ADR-0085).
 *
 * The object-level semantic roles (`stageField`, `highlightFields` /
 * deprecated `compactLayout`, `fieldGroups` + `Field.group`) are pointers
 * into the object's own field map. A dangling pointer is Zod-valid but
 * silently inert at render time — the exact "parsed, unmarked, silently
 * inert" shape ADR-0078 prohibits — so the completeness lint flags it here,
 * uniformly for `os build`/`os validate`, MCP authoring and hand authors.
 *
 * Every rule here is a warning, not an error: every consumer degrades
 * gracefully (an unknown `Field.group` renders in the ungrouped bucket, an
 * unknown `stageField` falls back to heuristics), so nothing is fully broken
 * — but the author almost certainly typo'd a name and should be told at
 * author time, not discover it by staring at an unchanged page.
 *
 * [#15254] ⛔ ONE position left, and the boundary is worth stating because
 * the key is still read below. `highlightFields` EXISTENCE — "the entry names
 * no field on this object" — is `validate-object-field-refs.ts`' judgement
 * (`object-field-ref-unknown`, `error`, on the runtime publish door as well
 * as the three commands), because the measured state was that a warning on
 * the CLI alone let the Studio click path publish a dangling reference green.
 * This module keeps the PROVENANCE question at that position
 * (`semantic-role-field-unprovisioned`): the entry resolves, and the column
 * behind it is an injected anchor with no storage. Existence and provenance
 * are different questions, and only one of them moved.
 */

import { readFieldGroupMembership } from '@objectstack/spec/data';
import { injectedColumnsFor, unprovisionedInjectedColumnsFor } from './system-fields.js';
import { objectsAsServed, recordsOf } from './object-graph.js';

export const FIELD_GROUP_UNDECLARED = 'field-group-undeclared';
export const FIELD_GROUP_EMPTY = 'field-group-empty';
export const FIELD_GROUP_SHADOWED = 'field-group-shadowed';
export const FIELD_GROUP_MEMBER_UNKNOWN = 'field-group-member-unknown';
export const SEMANTIC_ROLE_FIELD_UNKNOWN = 'semantic-role-field-unknown';
export const SEMANTIC_ROLE_FIELD_UNPROVISIONED = 'semantic-role-field-unprovisioned';

export type SemanticRoleSeverity = 'error' | 'warning';

export interface SemanticRoleFinding {
  /** Always `warning` today — all three rules are advisory (see module note). */
  severity: SemanticRoleSeverity;
  /** Diagnostic rule id, e.g. `field-group-undeclared`. */
  rule: string;
  /** Human-readable location, e.g. `object "invoice"`. */
  where: string;
  /** Config path, e.g. `objects[3]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

type AnyRec = Record<string, unknown>;

/**
 * Validate every object's semantic-role pointers. Returns the list of
 * findings (empty = clean). Advisory only — the caller must never fail the
 * build on these alone.
 */
export function validateSemanticRoles(stack: AnyRec): SemanticRoleFinding[] {
  const findings: SemanticRoleFinding[] = [];

  const objects = recordsOf(stack.objects);
  // [#35323] The same objects as the registry serves them, one to one and in
  // order with `objects` (`objectsAsServed`' contract): an `objectExtensions[]`
  // entry adds its fields to the owning object, and `ObjectExtensionSchema`
  // tells it to declare no group of its own — the owner declares the group and
  // each extension field opts in with `group`. Group MEMBERSHIP is therefore
  // judged over the served fields; everything else here stays the owner's own.
  const served = objectsAsServed(stack).objects;
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj || typeof obj !== 'object') continue; // tolerate junk entries
    const objName = typeof obj.name === 'string' ? obj.name : `(object ${i})`;
    const where = `object "${objName}"`;
    const path = `objects[${i}]`;

    const fields = (obj.fields && typeof obj.fields === 'object' && !Array.isArray(obj.fields))
      ? (obj.fields as Record<string, AnyRec | undefined>)
      : {};
    // [#35323] The fields an extension adds to this object, the declared ones
    // left out: members of the owner's groups, and names a group's `fields`
    // list may place, exactly as the served form and its derived layout read
    // them. Rule (a) stays on the owner's own `fields`, whose path it reports.
    const extensionFields: Record<string, AnyRec> = {};
    const servedObj = served[i];
    if (servedObj && servedObj !== obj) {
      for (const f of recordsOf(servedObj.fields)) {
        if (typeof f.name === 'string' && !Object.prototype.hasOwnProperty.call(fields, f.name)) extensionFields[f.name] = f;
      }
    }
    const servedFields: Record<string, AnyRec | undefined> = { ...extensionFields, ...fields };
    // Declared fields UNION the system columns the platform injects on THIS
    // object (#5378). A semantic role pointing at an injected-only column
    // (`highlightFields: ['owner_id']`, `stageField: 'owner_id'`) is a live
    // pointer — the column exists at render time — so warning that it "is not a
    // field on this object" was a false finding, and one with teeth: it pushed
    // apps into re-declaring system columns just to silence it (hotcrm#548, 6
    // objects). Same conditional derivation the registry's `applySystemFields`
    // consumes, so `ownership: 'none'` still has no `owner_id` to point at and
    // still warns.
    //
    // Only the EXISTENCE question widens. `fields` itself stays declared-only
    // below, which is what the group rules (a/b/d) want: an injected column
    // carries no `group`, is filtered out of default layouts anyway
    // (`FIELD_GROUP_SYSTEM_FIELDS`), and must not count as a group member or a
    // title candidate.
    const fieldNames = new Set([...Object.keys(servedFields), ...injectedColumnsFor(obj)]);
    // [#8116] The provenance half of the same #5378 widening: on an ADR-0015
    // `external` object the injected anchors resolve — so rule (c) rightly
    // stays silent — but the platform provisions no storage behind them, so a
    // pointer at one drives its consumers (default columns, cards, previews,
    // the highlight strip, stage detection) off a column that is blank on
    // every record. Existence and provenance are different questions; the set
    // is empty everywhere except external objects, and an author-DECLARED
    // column of the same name is the author's and never in it.
    const unprovisioned = unprovisionedInjectedColumnsFor(obj);
    const unprovisionedPointer = (slot: string, entry: string): SemanticRoleFinding => ({
      severity: 'warning',
      rule: SEMANTIC_ROLE_FIELD_UNPROVISIONED,
      where,
      path: `${path}.${slot}`,
      // [#22161] One verdict sentence; `where` names the object. Why an
      // injected anchor on an external object has no storage, and how this
      // differs from a pointer that names no field, are
      // `os explain semantic-role-field-unprovisioned`. The ADR-0015 citation
      // and the word "storage" stay: `validate-expressions.test.ts` holds this
      // finding and the expression site's to the same object, column and reason.
      message:
        `${slot} points at "${entry}", an injected system column with no storage on this external ` +
        `object (ADR-0015), so every consumer renders it empty on every record`,
      hint:
        `If the remote table really carries "${entry}", declare it in the object's own fields ` +
        `(mapped through the external binding's columnMap); otherwise point ${slot} at a real ` +
        `remote column.`,
    });

    // ── (a) Field.group → declared fieldGroups[].key ──
    const declaredGroups = new Set(
      (Array.isArray(obj.fieldGroups) ? obj.fieldGroups : [])
        .filter((g): g is AnyRec => !!g && typeof g === 'object')
        .map((g) => g.key)
        .filter((k): k is string => typeof k === 'string' && k.length > 0),
    );
    // [#27069] A group carrying `relatedList` stands for one related list's
    // body table, not a section of fields: no field may name it (the object
    // parse refuses one that does), so "no field references it" is its normal
    // state. Rules (b) and (d) judge sections of fields and skip it.
    const relatedListGroups = new Set(
      (Array.isArray(obj.fieldGroups) ? obj.fieldGroups : [])
        .filter((g): g is AnyRec => !!g && typeof g === 'object' && g.relatedList !== undefined)
        .map((g) => g.key)
        .filter((k): k is string => typeof k === 'string' && k.length > 0),
    );
    // Membership as the layout resolves it: a group's own `fields` list first,
    // else the older `Field.group` (`readFieldGroupMembership`, the same
    // resolution `deriveFieldGroupLayout` places sections from).
    // Injected columns count as fields a list may name (they exist at render
    // time); declared ones keep their own definitions.
    const membership = readFieldGroupMembership({
      fieldGroups: obj.fieldGroups,
      fields: { ...Object.fromEntries([...injectedColumnsFor(obj)].map((n) => [n, {}])), ...servedFields },
    });
    const referencedGroups = new Set<string>(
      [...membership.members].filter(([, names]) => names.length > 0).map(([key]) => key),
    );
    // ── (e) a group's `fields` list names a field the object does not declare ──
    // The parse skips such a name (removing a field must not make the object
    // unparseable), so the layout places nothing for it: almost always a typo
    // or a field removed without editing the list.
    (Array.isArray(obj.fieldGroups) ? obj.fieldGroups : []).forEach((g: unknown, gi: number) => {
      if (!g || typeof g !== 'object') return;
      const grp = g as AnyRec;
      if (!Array.isArray(grp.fields) || typeof grp.relatedList === 'string') return;
      grp.fields.forEach((name: unknown, fi: number) => {
        // `fieldNames`: declared fields AND the system columns the platform
        // injects here — a list may place `owner_id` without redeclaring it.
        if (typeof name !== 'string' || fieldNames.has(name)) return;
        findings.push({
          severity: 'warning',
          rule: FIELD_GROUP_MEMBER_UNKNOWN,
          where,
          path: `${path}.fieldGroups[${gi}].fields[${fi}]`,
          message:
            `${objName}: field group "${String(grp.key)}" lists "${name}", which is not a field on this ` +
            `object — the group places nothing for it`,
          hint:
            `Fix the name to one of ${objName}'s fields, or remove it from the group's fields list.`,
        });
      });
    });
    for (const [fname, f] of Object.entries(fields)) {
      const g = f?.group;
      if (typeof g !== 'string' || g.length === 0) continue;
      if (!declaredGroups.has(g)) {
        findings.push({
          severity: 'warning',
          rule: FIELD_GROUP_UNDECLARED,
          where,
          path: `${path}.fields.${fname}.group`,
          message:
            `${objName}.${fname}: group "${g}" is not declared in fieldGroups — ` +
            `the field renders in the ungrouped bucket, not under "${g}"`,
          hint:
            `Declare { key: '${g}', label: '…' } in ${objName}.fieldGroups, or fix ` +
            `the field's group reference. Group keys are snake_case and must match exactly.`,
        });
      }
    }

    // ── (b) declared group no field references ──
    for (const key of declaredGroups) {
      if (relatedListGroups.has(key)) continue;
      if (!referencedGroups.has(key)) {
        findings.push({
          severity: 'warning',
          rule: FIELD_GROUP_EMPTY,
          where,
          path: `${path}.fieldGroups`,
          message:
            `${objName}: fieldGroups declares "${key}" but no field references it — ` +
            `the group never renders`,
          hint:
            `List at least one field in its fields (fields: ['…']), or remove the unused ` +
            `group declaration.`,
        });
      }
    }

    // ── (c) semantic-role pointers name real fields ──
    const stage = obj.stageField;
    if (typeof stage === 'string' && stage.length > 0 && !fieldNames.has(stage)) {
      findings.push({
        severity: 'warning',
        rule: SEMANTIC_ROLE_FIELD_UNKNOWN,
        where,
        path: `${path}.stageField`,
        message:
          `${objName}: stageField "${stage}" is not a field on this object — ` +
          `consumers fall back to heuristic stage detection`,
        hint:
          `Point stageField at an existing select/status field, or set ` +
          `stageField: false to declare the object has no linear lifecycle.`,
      });
    } else if (typeof stage === 'string' && unprovisioned.has(stage)) {
      findings.push(unprovisionedPointer('stageField', stage));
    }

    const highlights = Array.isArray(obj.highlightFields)
      ? obj.highlightFields
      : Array.isArray(obj.compactLayout) // deprecated alias (pre-normalization input)
        ? obj.compactLayout
        : [];
    // [#15254] The EXISTENCE half of this position moved to
    // `validate-object-field-refs.ts` (`object-field-ref-unknown`, `error`,
    // and on the runtime publish door as well as the CLI). It is not
    // restated here: two findings on one path is noise, and the two tiers
    // would disagree about the same fact. What stays is the PROVENANCE
    // question, which is a different one — the entry resolves, and the
    // column behind it is an unprovisioned injected anchor (#8116).
    for (const entry of highlights) {
      if (typeof entry !== 'string' || entry.length === 0) continue;
      if (!fieldNames.has(entry)) continue;
      if (unprovisioned.has(entry)) findings.push(unprovisionedPointer('highlightFields', entry));
    }

    // ── (d) declared group fully shadowed on the detail page ──
    // The record's title field is the page H1 and never renders in the
    // details body. A group whose every visible member is the title therefore
    // renders on FORMS but silently never on detail pages — legal, but almost
    // never what the author pictured when they declared the group.
    //
    // The highlight strip no longer counts (objectstack#35849): the default
    // record page draws no strip and leaves every grouped field in its group
    // (objectstack#35891), so a highlighted field is drawn in the body like
    // any other. The rule used to hide the first six (RECORD_HIGHLIGHTS_MAX)
    // highlights from the body too, and judging that now would warn about
    // groups the page draws. Its reach is unchanged: objects that declare
    // `highlightFields`.
    const declaredStrings = highlights.filter(
      (h): h is string => typeof h === 'string' && h.length > 0,
    );
    if (declaredStrings.length > 0 && declaredGroups.size > 0) {
      // Mirror the renderer's title resolution: declared role first
      // (nameField, else the deprecated displayNameField), else the first
      // conventional display-field name present on the object.
      //
      // `primaryField` sat between those two until #6326 removed it. It is
      // declared nowhere in `packages/spec` — `ObjectSchema` rejects it with
      // `unrecognized_keys` — so the entry could never match on an object the
      // spec accepts, and reading it here advertised a title pointer authors
      // cannot write. `nameField` is ADR-0079's canonical one.
      const declaredTitle = [obj.nameField, obj.displayNameField]
        .find((v): v is string => typeof v === 'string' && v.length > 0 && fieldNames.has(v));
      const titleField = declaredTitle
        ?? ['name', 'full_name', 'title', 'subject', 'display_name'].find((c) => fieldNames.has(c));
      const hiddenFromBody = new Set<string>();
      if (titleField) hiddenFromBody.add(titleField);

      for (const key of declaredGroups) {
        if (relatedListGroups.has(key)) continue;
        const members = (membership.members.get(key) ?? [])
          .filter((fname) => servedFields[fname]?.hidden !== true);
        if (members.length === 0) continue; // rule (b) already covers empty groups
        if (!members.every((m) => hiddenFromBody.has(m))) continue;
        findings.push({
          severity: 'warning',
          rule: FIELD_GROUP_SHADOWED,
          where,
          path: `${path}.fieldGroups`,
          message:
            `${objName}: every field in group "${key}" (${members.join(', ')}) is ` +
            `the record title — the group renders on forms but never on detail pages`,
          hint:
            `Add another field to "${key}", or remove the group. (Detail pages show ` +
            `the record title as the page heading and leave it out of the body.)`,
        });
      }
    }
  }

  return findings;
}
