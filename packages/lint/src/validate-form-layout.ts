// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time form-layout diagnostics (#2578).
 *
 * Authored form views carry field and field-group references that are Zod-valid
 * but can be silently wrong at render time — the "parsed, unmarked, silently
 * inert" shape ADR-0078 prohibits. This lint catches them uniformly for
 * `os build` / `os validate`, MCP authoring and hand authors (ADR-0019).
 *
 * Every rule here is a warning, not an error — nothing is fully broken (an
 * unknown field name is skipped) — but each is almost certainly an authoring
 * mistake worth surfacing at author time:
 *
 * - `form-field-unknown` — a section references a field that is not on the
 *   form's bound object, so the field silently does not render.
 * - `form-section-group-unknown` — see {@link FORM_SECTION_GROUP_UNKNOWN}.
 *
 * ## Retired: `absolute-colspan-discouraged` (#17328)
 *
 * It fired on EVERY authored `colSpan`, `colSpan: 1` included, and asserted a
 * rendering consequence: "the form's column count is derived per surface
 * (mobile 1 / modal 2 / page 3-4), so a fixed span only aligns at one width".
 * Measured in Chromium on a real authored 3-column section at all three of the
 * widths that sentence names (390 / 720 / 1700), the misalignment does not
 * happen. The span is emitted as ONE container-query-scoped class clamped to
 * the section's declared column count, so it is grid-aligned at every width and
 * rendered overflow is 0px in every configuration — including `colSpan: 4` in a
 * 3-column section, the case that would overflow if the clamp did not work. The
 * clamp is the REASON the message was false, and this file's own note above
 * already recorded the clamp: it contradicted itself.
 *
 * The hint was the sharper half. It steered authors to `span: 'full'`, and
 * `span: 'full'` and `colSpan: 4` compile to the IDENTICAL class
 * (`@2xl:col-span-3`) and measure byte-identically — the rule warned about one
 * of them and recommended the other. At the modal width `span: 'full'` renders
 * pixel-identical to writing nothing at all, so an author who complied was left
 * worse off than one who ignored it.
 *
 * With no authored `colSpan` shape left that misbehaves there was nothing to
 * re-ground, so the rule was WITHDRAWN rather than narrowed: `colSpan: 1` emits
 * no class at all (inert), a `colSpan` within the column count renders exactly
 * as authored, and one above it clamps. `colSpan` itself is untouched and still
 * parses — only the diagnostic is gone. ⛔ Do not reintroduce a colSpan warning
 * from source reading: it takes a browser measurement naming an authored shape
 * that actually misrenders, and a positive control proving the probe fires on
 * it.
 *
 * Scope ([ADR-0159 D9]): every `forms[]` item, the one place an app authors a
 * form from protocol 19, plus a `views[]` entry that IS a bare form view —
 * both through the shared `view-walk.ts` walk ({@link formItemSites},
 * {@link formViewSites}). A view container holds lists only, so no form is
 * read out of one. Forms embedded inside page component trees are a
 * follow-up — the walk deliberately stays shallow so it never guesses at an
 * arbitrary component's object binding.
 */

import { collectionEntries } from './collection-entries.js';
import type { UserTextParams } from './finding-user-text.js';
// [#13855] The field-group reference question, shared with
// `validate-page-field-bindings` so both layout escape hatches resolve a
// `section.group` against one index and report the same way.
import {
  checkSectionGroupRefs,
  indexObjectFieldGroups,
  sectionGroupRefs,
} from './object-field-groups.js';
import { formItemName, formItemSites, formViewSites, viewObjectName } from './view-walk.js';
import { objectsAsServed, recordsOf } from './object-graph.js';

export const FORM_FIELD_UNKNOWN = 'form-field-unknown';
/**
 * [#13855] A section's `group` names a field group the bound object does not
 * declare. The reference form inherits the section's whole membership from that
 * group, so a dangling key leaves the section with no members and it does not
 * render at all. Advisory like both rules above — see `object-field-groups.ts`.
 */
export const FORM_SECTION_GROUP_UNKNOWN = 'form-section-group-unknown';

export type FormLayoutSeverity = 'error' | 'warning';

export interface FormLayoutFinding {
  /** Always `warning` today — both rules are advisory (see module note). */
  severity: FormLayoutSeverity;
  /** Diagnostic rule id, e.g. `form-field-unknown`. */
  rule: string;
  /** Human-readable location, e.g. `form "contract.intake"`. */
  where: string;
  /** Config path, e.g. `forms[2].sections[0].fields[3]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /**
   * The names this finding's user-facing sentence interpolates, set at both
   * advisory push sites; the sentences are `validate-form-layout.user-text.ts`
   * (`AuthoringFinding.userTextParams`).
   */
  userTextParams?: UserTextParams;
}

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * The bare-form site (the `views[]` entry itself) is NOT a phantom check, and
 * the distinction is worth keeping straight where this rule reads it: strict
 * `ViewSchema` refuses a `views[]` entry carrying root `sections` — measured,
 * `unrecognized_keys` naming `sections` — so on a parsed `defineStack` config
 * only the `forms[]` items can fire. But this rule is registered
 * `input: 'parsed'`, and `os lint` never parses: `runAuthoringRules` hands
 * `parsed` rules the NORMALIZED stack, where a raw (non-`defineStack`) config's
 * root `sections` is still present and still the author's mistake to hear about.
 *
 * The ladder itself — which rungs exist, which are filtered, and the schema
 * proof behind each — lives once in `view-walk.ts` (#6381). It used to be a
 * verbatim copy of `validate-visibility-predicates.ts`'s walker (#6248 → #6251);
 * a third independent copy in `validate-translatable-sections.ts` made three,
 * and three copies is how the next author fixes one and leaves two behind.
 */

/**
 * The name a USER sentence shows for a form or an object
 * (`validate-form-layout.user-text.ts`): its stored `label` when that is a
 * non-blank string, else `fallback`, the API name. Only `userTextParams` read
 * it; `where`, `message` and `hint` keep the API names (ruling of record on
 * analysis 7397883558, option B).
 */
function userTextName(doc: unknown, fallback: string): string {
  const label = doc && typeof doc === 'object' ? (doc as AnyRec).label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

/** A section field entry is either a bare field name or `{ field, colSpan, … }`. */
function fieldNameOf(entry: unknown): string | null {
  if (typeof entry === 'string') return entry.length > 0 ? entry : null;
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    const f = (entry as AnyRec).field;
    return typeof f === 'string' && f.length > 0 ? f : null;
  }
  return null;
}

/**
 * Validate authored form-view layout. Returns findings (empty = clean).
 * Advisory only — the caller must never fail the build on these alone.
 */
export function validateFormLayout(stack: AnyRec): FormLayoutFinding[] {
  const findings: FormLayoutFinding[] = [];

  // object name → its field-name set, for reference checking. [#30608] Over
  // the objects as SERVED (`objectsAsServed`, the package's one fold), as the
  // renderer reads the merged object: a section naming a field an
  // `objectExtensions` entry of the same artifact adds renders, so it is not
  // reported, and a field no body declares or extends still is. Existence
  // never asks which definition wins, so a field two packages tie on is a
  // known name. An object nothing extends keeps its declared read exactly
  // (map-shaped `fields` only); `served[i]` is the served form of
  // `declared[i]` (the fold's contract), and is a new record only for an
  // extended object, whose served `fields` is the fold's list. An object that
  // declares no field was judged against the empty set on `main` (every
  // section field reported), so an extension adding to it only takes its own
  // names out of that report: no verdict moves toward a refusal.
  const objectFields = new Map<string, Set<string>>();
  // object name → the name its user sentence shows (label, else API name).
  const objectShown = new Map<string, string>();
  const declared = recordsOf(stack.objects);
  const served = objectsAsServed(stack).objects;
  declared.forEach((obj, i) => {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) return;
    if (!objectShown.has(name)) objectShown.set(name, userTextName(served[i], name));
    const fields = served[i] !== obj
      ? recordsOf(served[i].fields).map((f) => f.name).filter((n): n is string => typeof n === 'string')
      : (obj.fields && typeof obj.fields === 'object' && !Array.isArray(obj.fields))
        ? Object.keys(obj.fields as AnyRec)
        : [];
    objectFields.set(name, new Set(fields));
  });
  // [#13855] object name → its declared field-group keys, for `section.group`.
  const objectFieldGroups = indexObjectFieldGroups(stack);

  // One judged form: the record, where it is, the name findings call it by,
  // the name its user sentence shows (its label, else that name) and the
  // object it binds.
  interface JudgedForm {
    view: AnyRec;
    path: string;
    name: string;
    shown: string;
    where: string;
    objName: string | undefined;
  }
  const judged: JudgedForm[] = [];

  // [ADR-0159 D9] `forms[]` items: a form carries its own `object`, so its
  // binding needs no fallback.
  for (const site of formItemSites(stack)) {
    const name = formItemName(site);
    judged.push({
      view: site.view,
      path: site.path,
      name,
      shown: userTextName(site.view, name),
      where: `form "${name}"`,
      objName: viewObjectName(site.view),
    });
  }

  for (const { rec: view, path: viewPath } of collectionEntries(stack.views, 'views')) {
    // A container names itself with `name`, or binds with `object` — and an
    // artifact-emitted one may carry neither, so the path is the last resort.
    const viewName = strName(view.name) ?? strName(view.object) ?? viewPath;
    const containerObject = viewObjectName(view);
    // [#16168] A container whose object lives on the LIST block
    // (`list.data.object`, `list.object` or `list.objectName` — any anchor
    // `viewObjectName` reads) has no `object` / `objectName` / `data.object` of
    // its own, so `containerObject` above is `undefined`. Same third rung
    // `validate-translatable-sections.ts` carries for its own sites.
    const listBinding = isRec(view.list) ? viewObjectName(view.list) ?? containerObject : undefined;
    for (const site of formViewSites(view, viewPath)) {
      judged.push({
        view: site.view,
        path: site.path,
        name: viewName,
        // The container is what Studio lists, so its label names the form.
        shown: userTextName(view, viewName),
        where: site.surface ? `view "${viewName}" · ${site.surface}` : `view "${viewName}"`,
        // The base rung is the shared `viewObjectName` (#6662); this FALLBACK
        // is deliberately NOT folded into the shared walker, because the
        // consumers compose it differently (see `view-walk.ts`).
        objName: viewObjectName(site.view) ?? containerObject ?? listBinding,
      });
    }
  }

  {
    for (const site of judged) {
      const viewName = site.name;
      const objName = site.objName;
      const formShown = site.shown;
      const objShown = objName ? objectShown.get(objName) ?? objName : '';
      const where = site.where;
      // Only reference-check when the bound object resolves; otherwise we can't.
      const known = objName ? objectFields.get(objName) : undefined;

      // `sections` (canonical) and `groups` (legacy alias → sections) both
      // hold FormSection objects. Reading both is what
      // #6248 does on this surface, for the same reason: a rule that judges only
      // the canonical spelling is silent on the legacy one, which is exactly the
      // half-coverage this issue is about.
      for (const bucket of ['sections', 'groups'] as const) {
        const sections = Array.isArray(site.view[bucket]) ? (site.view[bucket] as unknown[]) : [];

        // ── (c) [#13855] a section's `group` names a declared field group ──
        // Both buckets, for the reason (a) reads both: a rule that judges only
        // the canonical spelling is silent on the legacy one.
        //
        // The user sentence's names are added HERE, not in the shared helper:
        // its other host (`validate-page-field-bindings`) emits its group id
        // on no write the publish door judges, so it authors no sentence. The
        // helper returns a finding only when `objName` resolves, and each
        // finding's `path` is its reference's, which names the group.
        const groupRefs = sectionGroupRefs(sections, `${site.path}.${bucket}`);
        const groupAt = new Map(groupRefs.map((ref) => [ref.path, ref.key]));
        findings.push(
          ...checkSectionGroupRefs(groupRefs, objName, objectFieldGroups, where, FORM_SECTION_GROUP_UNKNOWN)
            .map((finding) => ({
              ...finding,
              userTextParams: { form: formShown, object: objShown, group: groupAt.get(finding.path) ?? '' },
            })),
        );

        for (let s = 0; s < sections.length; s++) {
          const sec = sections[s];
          const secFields = isRec(sec) && Array.isArray(sec.fields) ? (sec.fields as unknown[]) : [];
          for (let f = 0; f < secFields.length; f++) {
            const entry = secFields[f];
            const fname = fieldNameOf(entry);
            const fpath = `${site.path}.${bucket}[${s}].fields[${f}]`;

            // ── (a) section field references a real field on the bound object ──
            if (fname && known && !known.has(fname)) {
              findings.push({
                severity: 'warning',
                rule: FORM_FIELD_UNKNOWN,
                where,
                path: fpath,
                message:
                  `${viewName}: field "${fname}" is not a field on object "${objName}" — ` +
                  `it is silently skipped and never renders on the form`,
                hint:
                  `Fix the field name, or add "${fname}" to ${objName}. Section field ` +
                  `references must match the object's field names exactly.`,
                userTextParams: { form: formShown, object: objShown, field: fname },
              });
            }
          }
        }
      }
    }
  }

  return findings;
}
