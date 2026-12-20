// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ConversionContext, ConversionApplication, MetadataConversion } from '../../types.js';
import {
  FormSchema,
  PROJECTED_FORM_SOURCE_KEY,
  expandViewContainerWithDiagnostics,
  isAggregatedViewContainer,
  projectViewForms,
  type ProjectedFormItem,
} from '../../../ui/view.zod.js';
import { publicFormSlug } from '../../../ui/anonymous-form-intake.js';
import { deriveViewContainerObject } from '../../../ui/view-container-object.js';
import { type Dict, isDict } from '../shared.js';

/**
 * [ADR-0159 D7, card ⑤b] Forms leave `view`: each named form a stack authors
 * inside `views[]` moves to `forms[]` (protocol 19).
 *
 * The first conversion that moves an item between two stack collections. A
 * form reaches `views[]` in three shapes — a container's default `form`, a
 * `formViews` entry, a `viewKind: 'form'` item — and THE projection
 * ({@link projectViewForms}, ADR-0159 D5) is the one reader of all three: this
 * entry asks it which forms a body carries, under the names they are served as
 * today (ruled question 2: no form is renamed), and with the object binding
 * resolved. It never re-reads `formViews` by hand.
 *
 * **What happens to each form** (D7, in this order):
 *
 * 1. **Left in place, with a structured TODO** where the move is not lossless
 *    or not this entry's to decide: a body the projection cannot read (D6
 *    rule 7); a form whose `data.object` disagrees with the object its
 *    container or item binds (the name's prefix would not equal its `object`,
 *    D3); a `data` binding that is not a plain `{ provider: 'object' }`; a key
 *    a `form` item cannot carry (a view item's audience gate among them,
 *    which a move would drop); a name a `forms[]` item already holds, judged
 *    after the delete arm below, so an internal record form of a taken name
 *    is deleted rather than left.
 * 2. **Deleted and reported per form** when it is an internal record form,
 *    by ADR-0159 D1's three-part test and ⛔ not by a `sharing.enabled`
 *    test (the one the 18 lint rule on internal form views judged by; that
 *    rule is retired with protocol 19, and its successor on `form` items is
 *    `form-consumer-less`): it sits in a
 *    record-form slot (the container's default `form`, `formViews.default`,
 *    `formViews.create`, an item with `isDefault: true` or named
 *    `OBJECT.create`), declares no `sharing.publicLink`, no `type: 'form'`
 *    action in the stack targets it, and its holder declares no `overrides`.
 *    Its layout belongs to the object's `fieldGroups` (ruling item 3).
 * 3. **Moved** otherwise, with its body as written: `name`, `object` (the
 *    binding lifted out of `data`), the form body at the top level (ruled
 *    question 5), and the holder's `label`, `overrides`, `protection` and
 *    envelope. ⛔ Never dropped:
 *    - **(D7-a)** a form that declares a `sharing.publicLink`, switched on or
 *      off, in whatever slot, moves with its `sharing` block as written, the
 *      switch included: a switched-off form that keeps its link is an explicit
 *      withdrawal, and deleting it would re-open the form;
 *    - a form a `type: 'form'` action opens moves;
 *    - **(D7-b)** a form held by an item or a container that declares
 *      `overrides` moves whatever its body and slot, with the declaration.
 *      This entry cannot read the base's source, and a link-less override
 *      over a linked base form is what keeps that address closed. `os
 *      validate`, which sees both packages, refuses the one whose base ships
 *      no form of that name (ADR-0159 TL;DR 10, this record's reading past
 *      ruling item 3).
 *
 * A container keeps its lists; a container left with no member is removed. A
 * pair of forms that both declare one public address (a retired form that keeps
 * its link beside its successor) is moved as written, both of them, and listed
 * through the TODO channel: the author clears the retired form's link (ruled
 * question 3, this record's reading of "holds").
 *
 * **Retired from the load path from day one.** The move is reached by
 * `os migrate meta --from 18` over sources, and by the artifact forward door
 * (`applyArtifactForwardConversions`, `@objectstack/metadata-core`), which
 * replays it in its ordinary window so a package artifact built before 19
 * reads as the package its migrated source would build. ⛔ It is NOT
 * replayed over stored rows: `applyConversionsToStoredItem` wraps one row in
 * its own type's collection and reads that collection back, so this entry there
 * would drop every form, withdrawals included, out of every stored `view` row.
 * It is on `STORED_ROWS_NOT_REWRITTEN` (`stored.ts`); stored rows move through
 * the ceremony the major's upgrade command runs (ADR-0159 D7, card ⑤a).
 *
 * Idempotent by construction: a second run finds no form in `views[]` to move,
 * and every form it left in place it leaves again.
 *
 * Its D3 entry is `view-forms-move-to-form-type`.
 */

const ID = 'view-forms-to-form-items';

/** The form-family slots of a container a record create or edit form sat in (D7). */
const RECORD_FORM_CONTAINER_SLOTS = new Set(['form', 'formViews.default', 'formViews.create']);

/** The keys a `form` item may carry: {@link FormSchema}'s shape, read by reference. */
function formItemKeys(): ReadonlySet<string> {
  return new Set(Object.keys((FormSchema as unknown as { shape: Record<string, unknown> }).shape));
}

/** Whether a form body declares a public address at all — switched on or off (D7-a). */
function declaresPublicLink(body: Dict): boolean {
  return isDict(body.sharing) && body.sharing.publicLink !== undefined && body.sharing.publicLink !== null;
}

/** The slug a form body publishes or holds, switched on or off; `undefined` when it names none. */
function heldSlug(body: Dict): string | undefined {
  if (!isDict(body.sharing) || typeof body.sharing.publicLink !== 'string' || body.sharing.publicLink === '') return undefined;
  return publicFormSlug(body.sharing.publicLink);
}

/**
 * Every literal target of a `type: 'form'` action anywhere in the stack.
 *
 * Read over the whole stack rather than the registered action slots alone: an
 * over-read only keeps a form (moved instead of deleted), while a missed
 * target would delete a form an action opens. An interpolated target names no
 * form statically and keeps none.
 *
 * Each object is walked once from the shallowest depth it is reached at, so a
 * graph that refers back to itself (a boot definition's live `plugins[]`)
 * costs one pass, and the targets found are exactly those within the depth
 * bound.
 */
function formActionTargets(stack: Dict): Set<string> {
  const out = new Set<string>();
  const walkedAt = new WeakMap<object, number>();
  const walk = (value: unknown, depth: number): void => {
    if (depth > 40 || value === null || typeof value !== 'object') return;
    const seen = walkedAt.get(value);
    if (seen !== undefined && seen <= depth) return;
    walkedAt.set(value, depth);
    if (Array.isArray(value)) {
      for (const v of value) walk(v, depth + 1);
      return;
    }
    const rec = value as Dict;
    if (rec.type === 'form' && typeof rec.target === 'string' && rec.target !== '' && !rec.target.includes('{')) {
      out.add(rec.target);
    }
    for (const v of Object.values(rec)) walk(v, depth + 1);
  };
  walk(stack, 0);
  return out;
}

/**
 * The slot of each form a container carries, keyed by the name the projection
 * serves it as: `form` for the default form, `formViews.KEY` for a named one.
 * The spec's own expansion decides the names (collisions included); its named
 * forms are the `formViews` entries in key order, then the default.
 */
function containerFormSlots(view: Dict, object: string): Map<string, string> {
  const slots = new Map<string, string>();
  const forms = expandViewContainerWithDiagnostics(object, view).items.filter((item) => item.viewKind === 'form');
  const named = forms.filter((item) => item.isDefault !== true);
  const keys = isDict(view.formViews) ? Object.keys(view.formViews).filter((k) => isDict((view.formViews as Dict)[k])) : [];
  keys.forEach((key, i) => {
    if (named[i]) slots.set(named[i].name, `formViews.${key}`);
  });
  const defaultForm = forms.find((item) => item.isDefault === true);
  if (defaultForm) slots.set(defaultForm.name, 'form');
  return slots;
}

/** What the move does with one projected form. */
type Outcome =
  | { kind: 'keep'; reason: string }
  | { kind: 'delete' }
  | { kind: 'move'; item: Dict };

interface Judge {
  readonly allowed: ReadonlySet<string>;
  readonly targets: ReadonlySet<string>;
  readonly taken: Set<string>;
}

/**
 * Decide one form (D7). `recordSlot` says whether it sits in a record-form
 * slot; the projected item already carries the holder's `overrides`.
 */
function judge(form: ProjectedFormItem, recordSlot: boolean, j: Judge): Outcome {
  const { name, object, [PROJECTED_FORM_SOURCE_KEY]: _mark, ...rest } = form;
  const cut = name.lastIndexOf('.');
  const prefix = cut > 0 ? name.slice(0, cut) : undefined;
  if (prefix !== object) {
    return {
      kind: 'keep',
      reason:
        `The form '${name}' submits into '${object}' (its \`data.object\`), but its container or item binds `
        + `'${prefix ?? name}', so its name could not be its object's \`OBJECT.KEY\` (ADR-0159 D3). Left in place: `
        + `decide which object the form belongs to, then move it to \`forms:\` by hand as \`{ name: '${object}.KEY', `
        + `object: '${object}', … }\`, or bind it to '${prefix ?? name}' and run the command again.`,
    };
  }
  const body: Dict = { ...rest };
  if (body.data !== undefined) {
    const data = body.data;
    const plain = isDict(data)
      && data.provider === 'object'
      && (data.object === undefined || data.object === object)
      && Object.keys(data).every((k) => k === 'provider' || k === 'object');
    if (!plain) {
      return {
        kind: 'keep',
        reason:
          `The form '${name}' is bound by \`data\` (${JSON.stringify(data)}), which is not a plain object binding. `
          + 'A `form` item is bound by `object` alone (ADR-0159 D2), and a form bound to a JSON Schema is a Studio '
          + 'metadata form, not a `form` item. Left in place: rebind it to its object and run the command again, or '
          + 'move it by hand.',
      };
    }
    delete body.data;
  }
  const foreign = Object.keys(body).filter((k) => !j.allowed.has(k));
  if (foreign.length > 0) {
    return {
      kind: 'keep',
      reason:
        `The form '${name}' carries ${foreign.map((k) => `\`${k}\``).join(', ')}, which a \`form\` item does not `
        + 'carry, so the move would drop it (an audience gate dropped would widen who can read the form). Left in '
        + 'place: decide what the key should become, then move the form to `forms:` by hand.',
    };
  }
  const declaresOverride = isDict(body.overrides);
  if (recordSlot && !declaresOverride && !declaresPublicLink(body) && !j.targets.has(name)) {
    return { kind: 'delete' };
  }
  if (j.taken.has(name)) {
    return {
      kind: 'keep',
      reason:
        `\`forms:\` already holds a form named '${name}', so this one cannot move beside it (one form per name per `
        + 'package). Left in place: keep one of the two, then run the command again.',
    };
  }
  j.taken.add(name);
  return { kind: 'move', item: { name, object, ...body } };
}

/** Rebuild a container without the slots that left it. `undefined` when nothing of it is left. */
function containerWithout(view: Dict, slots: ReadonlySet<string>): Dict | undefined {
  const next: Dict = { ...view };
  if (slots.has('form')) delete next.form;
  if (isDict(view.formViews)) {
    const kept: Dict = {};
    for (const [key, entry] of Object.entries(view.formViews)) {
      if (!slots.has(`formViews.${key}`)) kept[key] = entry;
    }
    if (Object.keys(kept).length === 0) delete next.formViews;
    else if (Object.keys(kept).length !== Object.keys(view.formViews).length) next.formViews = kept;
  }
  const hasMember = ['list', 'listViews', 'form', 'formViews'].some((k) => next[k] !== undefined && next[k] !== null);
  return hasMember ? next : undefined;
}

/**
 * The `name` of every section of a `sections` array anywhere under `value`,
 * within the depth bound.
 *
 * Each object is walked from the shallowest depth it is reached at, as
 * {@link formActionTargets} walks: a graph that refers back to itself costs
 * one pass, and an object first reached deep, where the bound cut its
 * subtree, is walked again when it is reached nearer the root.
 */
function sectionNamesUnder(value: unknown, out: Set<string>, depth = 0, walkedAt = new WeakMap<object, number>()): void {
  if (depth > 40 || value === null || typeof value !== 'object') return;
  const seen = walkedAt.get(value);
  if (seen !== undefined && seen <= depth) return;
  walkedAt.set(value, depth);
  if (Array.isArray(value)) {
    for (const v of value) sectionNamesUnder(v, out, depth + 1, walkedAt);
    return;
  }
  for (const [key, v] of Object.entries(value as Dict)) {
    if (key === 'sections' && Array.isArray(v)) {
      for (const s of v) if (isDict(s) && typeof s.name === 'string' && s.name !== '') out.add(s.name);
    }
    sectionNamesUnder(v, out, depth + 1, walkedAt);
  }
}

/**
 * A form body's section bucket as the parse reads it: `sections` when present,
 * else the legacy `groups` alias the parse folds onto `sections`
 * (`foldFormGroupsIntoSections` in `view.zod.ts`). The move carries a body as
 * written and no conversion folds the alias, so a moved or kept form may still
 * name its sections through `groups`, and the translation of each is read on
 * the folded `sections`.
 */
function formSectionBucket(form: Dict): unknown {
  return form.sections !== undefined ? form.sections : form.groups;
}

/**
 * The section names of `object` something in the moved stack still declares:
 * its field group keys, those of this stack's `objectExtensions` entries that
 * extend it, in `fieldGroups` or added by a `place` entry (`os validate`
 * registers an extension's groups as section anchors of its target), a section of anything in its object definition, of a
 * `forms[]` item or a view form bound to it (read through
 * {@link formSectionBucket}), and any section of any page (a record page's
 * sections bind through the page's object, which this does not resolve: an
 * over-read only keeps a tail out of the list).
 */
function declaredSections(stack: Dict, object: string): Set<string> {
  const out = new Set<string>();
  const addGroupKeys = (groups: unknown) => {
    for (const g of Array.isArray(groups) ? groups : []) {
      if (isDict(g) && typeof g.key === 'string') out.add(g.key);
    }
  };
  for (const o of Array.isArray(stack.objects) ? stack.objects : []) {
    if (!isDict(o) || o.name !== object) continue;
    addGroupKeys(o.fieldGroups);
    sectionNamesUnder(o, out);
  }
  for (const e of Array.isArray(stack.objectExtensions) ? stack.objectExtensions : []) {
    if (!isDict(e) || e.extend !== object) continue;
    addGroupKeys(e.fieldGroups);
    // [#40925] A group a `place` entry adds is a section anchor of the target too.
    addGroupKeys((Array.isArray(e.place) ? e.place : []).map((p) => (isDict(p) ? p.group : undefined)));
  }
  for (const f of Array.isArray(stack.forms) ? stack.forms : []) {
    if (isDict(f) && f.object === object) sectionNamesUnder({ sections: formSectionBucket(f) }, out);
  }
  for (const v of Array.isArray(stack.views) ? stack.views : []) {
    for (const form of projectViewForms(v).forms) {
      if (form.object === object) sectionNamesUnder({ sections: formSectionBucket(form) }, out);
    }
  }
  sectionNamesUnder(stack.pages, out);
  return out;
}

/**
 * The form names the moved stack still serves: its `forms[]` items and the
 * forms its `views[]` bodies still project (D5).
 */
function formNamesHeld(stack: Dict): Set<string> {
  const out = new Set<string>();
  for (const f of Array.isArray(stack.forms) ? stack.forms : []) {
    if (isDict(f) && typeof f.name === 'string') out.add(f.name);
  }
  for (const v of Array.isArray(stack.views) ? stack.views : []) {
    for (const form of projectViewForms(v).forms) out.add(form.name);
  }
  return out;
}

/**
 * List the translation tails a deleted record form leaves with no reader. The
 * tails are left in place (this conversion never edits a translation) and
 * listed beside the `_views` tails `translation-view-form-tails-to-forms` lists
 * for the same form. Both bundle shapes are read: a locale → data entry and a
 * bare item.
 *
 * - `objects.OBJECT._sections.NAME`: a form section's `name` exists only for
 *   that lookup, so once the form is gone, and nothing else of the object
 *   declares the name, `os validate` refuses the tail.
 * - `forms['OBJECT.KEY']` (ADR-0159 D8): the form's own entry, keyed by the
 *   deleted name. The translator reads it for a form of that name only, so
 *   once no form of the stack holds the name nothing reads any of it; a name a
 *   `forms[]` item, or a form left in `views[]`, still holds keeps its entry
 *   out of the list.
 */
function reportDeletedFormTails(
  stack: Dict,
  deleted: ReadonlyArray<{ object: string; name: string; sections: readonly string[] }>,
  todo: (path: string, from: unknown, reason: string) => void,
): void {
  if (deleted.length === 0 || !Array.isArray(stack.translations)) return;
  const held = formNamesHeld(stack);
  const deadForms = [...new Set(deleted.map((d) => d.name))].filter((name) => !held.has(name));
  const owners = new Map<string, Map<string, string>>();
  for (const { object, name, sections } of deleted) {
    let byName = owners.get(object);
    if (!byName) owners.set(object, (byName = new Map()));
    for (const section of sections) if (!byName.has(section)) byName.set(section, name);
  }
  for (const [object, byName] of owners) {
    const declared = declaredSections(stack, object);
    for (const section of declared) byName.delete(section);
  }
  const readForms = (data: Dict, path: string) => {
    if (!isDict(data.forms)) return;
    for (const name of deadForms) {
      // Own keys only, as below.
      if (!Object.prototype.hasOwnProperty.call(data.forms, name)) continue;
      const entry = data.forms[name];
      if (entry === undefined) continue;
      todo(`${path}.forms['${name}']`, entry,
        `The internal record form '${name}' this move deleted was the only form of this stack with that name, and `
        + `\`forms['${name}']\` is read for a form of that name alone. Left in place: if no form of another package `
        + 'is named so, delete this entry; otherwise keep it.');
    }
  };
  const readSections = (data: Dict, path: string) => {
    if (!isDict(data.objects)) return;
    for (const [object, byName] of owners) {
      const objectData = data.objects[object];
      if (!isDict(objectData) || !isDict(objectData._sections)) continue;
      for (const [section, form] of byName) {
        // Own keys only: a section named like an `Object.prototype` member is not a tail.
        if (!Object.prototype.hasOwnProperty.call(objectData._sections, section)) continue;
        const tail = objectData._sections[section];
        if (tail === undefined) continue;
        todo(`${path}.objects.${object}._sections.${section}`, tail,
          `The internal record form '${form}' this move deleted was the only part of this stack that named the `
          + `section '${section}' of '${object}'. Left in place: if no form, field group or page of another package `
          + `names that section, delete these tails; otherwise keep them.`);
      }
    }
  };
  const readData = (data: Dict, path: string) => {
    readSections(data, path);
    readForms(data, path);
  };
  stack.translations.forEach((entry, i) => {
    if (!isDict(entry)) return;
    const path = `translations[${i}]`;
    readData(entry, path);
    for (const [locale, data] of Object.entries(entry)) {
      if (isDict(data) && (isDict(data.objects) || isDict(data.forms))) readData(data, `${path}.${locale}`);
    }
  });
}

function moveForms(stack: Dict, emit: (detail: ConversionApplication) => void, context?: ConversionContext): Dict {
  const views = stack.views;
  if (!Array.isArray(views)) return stack;
  if (stack.forms !== undefined && !Array.isArray(stack.forms)) return stack;
  const existing = (stack.forms as unknown[] | undefined) ?? [];
  const j: Judge = {
    allowed: formItemKeys(),
    targets: formActionTargets(stack),
    taken: new Set(existing.filter(isDict).map((f) => f.name).filter((n): n is string => typeof n === 'string')),
  };
  const todo = (path: string, from: unknown, reason: string) =>
    context?.reportTodo?.({ path, from: typeof from === 'string' ? from : JSON.stringify(from), reason });

  const moved: Array<{ item: Dict; path: string }> = [];
  const deleted: Array<{ object: string; name: string; sections: string[] }> = [];
  const noteDeleted = (form: ProjectedFormItem) => {
    const sections = new Set<string>();
    sectionNamesUnder({ sections: formSectionBucket(form) }, sections);
    deleted.push({ object: form.object, name: form.name, sections: [...sections] });
  };
  const nextViews: unknown[] = [];
  let changed = false;

  views.forEach((view, i) => {
    const path = `views[${i}]`;
    if (!isDict(view)) {
      nextViews.push(view);
      return;
    }
    const projection = projectViewForms(view);
    if (projection.unreadable) {
      todo(path, view.name ?? path, `This view carries form content that cannot be read: ${projection.unreadable.reason}. `
        + 'Left in place: repair the form (a `form` or `formViews` entry that is an object, a `viewKind: \'form\'` item '
        + 'with a `config` object), then run the command again.');
      nextViews.push(view);
      return;
    }
    if (projection.forms.length === 0) {
      nextViews.push(view);
      return;
    }
    if (isAggregatedViewContainer(view)) {
      const object = deriveViewContainerObject(view);
      const slotOf = object === undefined ? new Map<string, string>() : containerFormSlots(view, object);
      const gone = new Set<string>();
      for (const form of projection.forms) {
        const slot = slotOf.get(form.name);
        const sitePath = slot === undefined ? path : `${path}.${slot}`;
        const outcome = slot === undefined
          ? { kind: 'keep' as const, reason: `The form '${form.name}' could not be matched to its slot in the container. Left in place: move it to \`forms:\` by hand.` }
          : judge(form, RECORD_FORM_CONTAINER_SLOTS.has(slot), j);
        if (outcome.kind === 'keep') {
          todo(sitePath, form.name, outcome.reason);
          continue;
        }
        gone.add(slot!);
        if (outcome.kind === 'delete') {
          noteDeleted(form);
          emit({ from: sitePath, to: '(removed)', path: sitePath });
        }
        else {
          moved.push({ item: outcome.item, path: sitePath });
          emit({ from: sitePath, to: `forms[name=${form.name}]`, path: sitePath });
        }
      }
      if (gone.size === 0) {
        nextViews.push(view);
        return;
      }
      changed = true;
      const rest = containerWithout(view, gone);
      if (rest !== undefined) nextViews.push(rest);
      return;
    }
    // A `viewKind: 'form'` item: the projection read exactly one form out of it.
    const form = projection.forms[0]!;
    const itemObject = typeof view.object === 'string' ? view.object : form.object;
    const recordSlot = view.isDefault === true || view.name === `${itemObject}.create`;
    const outcome = judge(form, recordSlot, j);
    if (outcome.kind === 'keep') {
      todo(path, form.name, outcome.reason);
      nextViews.push(view);
      return;
    }
    changed = true;
    if (outcome.kind === 'delete') {
      noteDeleted(form);
      emit({ from: path, to: '(removed)', path });
    }
    else {
      moved.push({ item: outcome.item, path });
      emit({ from: path, to: `forms[name=${form.name}]`, path });
    }
  });

  if (!changed) return stack;

  // Ruled question 3 (this record's reading of "holds"): two forms on one
  // address are moved as written and listed for the author.
  const holders = new Map<string, string[]>();
  for (const f of [...existing.filter(isDict), ...moved.map((m) => m.item)]) {
    const slug = heldSlug(f);
    if (slug === undefined || typeof f.name !== 'string') continue;
    holders.set(slug, [...(holders.get(slug) ?? []), f.name]);
  }
  for (const { item, path } of moved) {
    const slug = heldSlug(item);
    const names = slug === undefined ? [] : holders.get(slug) ?? [];
    if (names.length > 1) {
      todo(path, item.name, `Moved as written, but the forms ${names.map((n) => `'${n}'`).join(' and ')} all declare the `
        + `public address '${slug}'. A form holds its address while its link names it, switched on or off, so \`os validate\` `
        + 'and the next save refuse the pair. Clear the retired form\'s `sharing.publicLink`.');
    }
    if (isDict(item.overrides)) {
      const base = typeof item.overrides.package === 'string' ? item.overrides.package : 'its base';
      todo(path, item.name, `Moved with its \`overrides\` declaration whatever its body (ADR-0159 D7-b): this command cannot `
        + `read ${base}'s source. Run \`os validate\`: where ${base} ships no form named '${String(item.name)}', it refuses the `
        + 'item, and the way out is to remove it (a record form\'s layout belongs to the object\'s field groups) or to '
        + 'correct its name.');
    }
  }

  const next: Dict = { ...stack, forms: [...existing, ...moved.map((m) => m.item)] };
  if (nextViews.length > 0) next.views = nextViews;
  else delete next.views;
  reportDeletedFormTails(next, deleted, todo);
  return next;
}

const viewFormsToFormItems: MetadataConversion = {
  id: ID,
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '18.6.0',
  surface: 'view.form / view.formViews.<key> / view (viewKind: \'form\') → form',
  summary:
    'a form leaves `view` and becomes a `form` item (ADR-0159): each named form in `views[]` — a container\'s '
    + '`form`, a `formViews` entry, a `viewKind: \'form\'` item — moves to `forms[]` under the name it is served as, '
    + 'its binding lifted to `object` and its body at the top level, with its `sharing` block, switch and `overrides` '
    + 'declaration as written; an internal record form (a record-form slot, no public link, no action that opens it, '
    + 'no `overrides`) is deleted, because New and Edit lay out by the object\'s field groups; a container left with '
    + 'no member is removed',
  apply: moveForms,
  fixture: {
    before: {
      actions: [
        // Opens `fmv_case.intake` by name, so that form moves.
        { name: 'fmv_open_create', label: 'Open', type: 'form', target: 'fmv_case.intake' },
      ],
      views: [
        {
          object: 'fmv_case',
          list: { type: 'grid', columns: ['subject'] },
          // Internal: the default slot, no link, nothing opens it, no `overrides`. Deleted.
          form: { type: 'simple', sections: [{ fields: [{ field: 'subject' }] }] },
          formViews: {
            // An action opens it by name. Moved.
            intake: { type: 'simple', title: 'Intake', sections: [{ fields: [{ field: 'subject' }] }] },
          },
        },
        {
          object: 'fmv_case',
          // A container of forms only: emptied, so removed.
          formViews: {
            // D7-a: a public form switched off in a record-form slot. Moved with its switch.
            default: {
              type: 'simple',
              sharing: { enabled: false, allowAnonymous: true, publicLink: '/forms/fmv-closed' },
              sections: [{ fields: [{ field: 'subject' }] }],
            },
            web: {
              type: 'simple',
              data: { provider: 'object', object: 'fmv_case' },
              sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/fmv-web' },
              sections: [{ fields: [{ field: 'subject' }] }],
            },
          },
        },
        // D7-b: an override held in a record-form slot with no link. Moved with the declaration.
        {
          name: 'fmv_case.create',
          object: 'fmv_case',
          viewKind: 'form',
          isDefault: true,
          order: 1,
          label: 'Create case',
          overrides: { package: 'com.example.fmv', basedOn: '1.0.0' },
          config: { type: 'simple', sections: [{ fields: [{ field: 'subject' }] }] },
        },
        // A list item is never touched.
        { name: 'fmv_case.all', object: 'fmv_case', viewKind: 'list', config: { type: 'grid', columns: ['subject'] } },
      ],
    },
    after: {
      actions: [
        { name: 'fmv_open_create', label: 'Open', type: 'form', target: 'fmv_case.intake' },
      ],
      views: [
        { object: 'fmv_case', list: { type: 'grid', columns: ['subject'] } },
        { name: 'fmv_case.all', object: 'fmv_case', viewKind: 'list', config: { type: 'grid', columns: ['subject'] } },
      ],
      forms: [
        { name: 'fmv_case.intake', object: 'fmv_case', type: 'simple', title: 'Intake', sections: [{ fields: [{ field: 'subject' }] }] },
        {
          name: 'fmv_case.default',
          object: 'fmv_case',
          type: 'simple',
          sharing: { enabled: false, allowAnonymous: true, publicLink: '/forms/fmv-closed' },
          sections: [{ fields: [{ field: 'subject' }] }],
        },
        {
          name: 'fmv_case.web',
          object: 'fmv_case',
          type: 'simple',
          sharing: { enabled: true, allowAnonymous: true, publicLink: '/forms/fmv-web' },
          sections: [{ fields: [{ field: 'subject' }] }],
        },
        {
          name: 'fmv_case.create',
          object: 'fmv_case',
          type: 'simple',
          sections: [{ fields: [{ field: 'subject' }] }],
          label: 'Create case',
          overrides: { package: 'com.example.fmv', basedOn: '1.0.0' },
        },
      ],
    },
    // The deleted default form, three moves out of containers, one item moved.
    expectedNotices: 5,
  },
};

export { viewFormsToFormItems };
