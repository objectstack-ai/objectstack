// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ConversionApplication, ConversionContext, MetadataConversion } from '../../types.js';
import { mapPageComponents } from '../../walk.js';
import { type Dict, isDict } from '../shared.js';
import { inPackage, packageBodiesOf, readApp, withPackageBodies } from './app-packages.js';
import { findPlacingGroup, groupAt } from './field-inline-grid-keys-to-placing-group.js';

/** A key that names something: a non-empty string. */
const named = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** The entry saves a parent total (`totalField`) and names no child column to sum. */
const owesAmountField = (entry: Dict): boolean => named(entry.totalField) && !named(entry.amountField);

/**
 * [#41948] An empty `amountField` on an entry that saves no parent total. The
 * parse refuses the empty string from protocol 19. `LineItemsPanel` reads it as
 * absent, so there it is deleted, lossless. A detail entry differs: see
 * {@link loneEmptyIsAbsent}.
 */
const emptyAmountField = (entry: Dict): boolean => entry.amountField === '' && !owesAmountField(entry);

/**
 * `MasterDetailForm` keeps an entry exactly as authored when it names
 * `relationshipField` and at least one column and gives every column a `type`:
 * its config is the entry itself, and no `amountField` is taken from the child
 * object or the placing group.
 */
function keptAsAuthored(entry: Dict): boolean {
  const columns = entry.columns;
  return named(entry.relationshipField)
    && Array.isArray(columns) && columns.length > 0
    && columns.every((column) => isDict(column) && !!column.type);
}

function withoutAmountField(entry: Dict): Dict {
  const rest = { ...entry };
  delete rest.amountField;
  return rest;
}

/**
 * Does an extension of `child` in the stack add or replace `relationshipField`,
 * or, where that field was derived rather than authored (`derivedFrom` names
 * the parent), add a field whose `reference` is the parent? Either can move the
 * column the renderer summed away from what the authored child object says.
 */
function extensionTouchesRelationship(
  stack: Dict, child: unknown, relationshipField: string, derivedFrom: string | undefined,
): boolean {
  const extensions = Array.isArray(stack.objectExtensions) ? stack.objectExtensions : [];
  return extensions.some((ext) => {
    if (!isDict(ext) || ext.extend !== child || !isDict(ext.fields)) return false;
    return Object.entries(ext.fields).some(([name, def]) =>
      name === relationshipField || (derivedFrom !== undefined && isDict(def) && def.reference === derivedFrom));
  });
}

/**
 * The `inlineAmountField` the child's relationship field declares, as
 * `MasterDetailForm` resolves it for a detail entry it does not keep as
 * authored ({@link keptAsAuthored}), or `undefined` when this stack cannot
 * prove it (`{ declared: undefined }` is a proven absence).
 *
 * Such an entry is resolved against the child object's schema
 * (`deriveDetail`). The relationship field is the authored
 * `relationshipField`, else the child's `master_detail` (then `lookup`) field
 * whose `reference` is the parent object (`findRelationshipField`). The answer
 * is proven only when the stack carries the child object and the field can be
 * named.
 *
 * [#41948] The renderer read the child object as served, with every extension
 * folded in, while `stack.objects` is the object as authored. An extension of
 * the child (`objectExtensions[]`, `extend` naming it) whose `fields` adds or
 * replaces the relationship field can change the `inlineAmountField` read, and
 * one that adds a field whose `reference` is the parent can change which field
 * a derived relationship resolves to. Where one of those is in the stack the
 * column is not proven from the authored object alone, so nothing is written
 * (`fieldPatches` cannot touch either: it patches display keys only). An
 * environment overlay of the child is not in the stack at all.
 *
 * [#41948] A stored page row converts with the environment's stored object and
 * `object_extension` rows of its state beside it (`applyConversionsToStoredItems`),
 * so a child stored there is in this stack and an extension row of it is read
 * as above. A child the stack does not carry (a code-defined object, whose
 * relationship field the stored pass cannot read) lands on the not-proven path.
 *
 * The value may already sit on the parent's placing field group as
 * `amountField`: `field-inline-grid-keys-to-placing-group` (19.1) moves it
 * there, and a row re-saved after that move keeps it only there.
 * `MasterDetailForm` resolves that group's `amountField` for an entry that
 * names none, so where the stack carries the parent and the group naming the
 * list declares one, that column is the one summed. It is read BEFORE the FK's:
 * where both declare one, the 19.1 move deletes the FK's and the group's
 * stands, so the column is the same before and after the object rows convert.
 *
 * [#41948] Where two objects of the stack carry the child's or the parent's
 * name (a stored row the runtime declines beside the one it serves, or two
 * rows of one name), nothing here says which one is served: not proven.
 */
function declaredInlineAmountField(stack: Dict, entry: Dict, parentObject: unknown): { declared: string | undefined } | undefined {
  const objects = stack.objects;
  if (!Array.isArray(objects)) return undefined;
  // [#41948] Two rows of the child's or the parent's name: which one the runtime serves is not read here.
  if (holdsTwice(objects, entry.childObject) || (named(parentObject) && holdsTwice(objects, parentObject))) return undefined;
  const child = objects.find((o): o is Dict => isDict(o) && o.name === entry.childObject);
  if (!child || !isDict(child.fields)) return undefined;
  const fields = child.fields;

  let relationshipField: string | undefined = named(entry.relationshipField) ? entry.relationshipField : undefined;
  const derivedFrom = !relationshipField && named(parentObject) ? parentObject : undefined;
  if (derivedFrom) {
    let lookupMatch: string | undefined;
    for (const [name, def] of Object.entries(fields)) {
      if (!isDict(def) || def.reference !== derivedFrom) continue;
      if (def.type === 'master_detail') { relationshipField = name; break; }
      if (def.type === 'lookup' && !lookupMatch) lookupMatch = name;
    }
    relationshipField ??= lookupMatch;
  }
  if (!relationshipField) return undefined;
  if (extensionTouchesRelationship(stack, entry.childObject, relationshipField, derivedFrom)) return undefined;
  // The placing group's value first: where both declare one, the group's is the one served.
  const moved = movedAmountField(stack, parentObject, entry.childObject, relationshipField);
  if (moved !== undefined) return { declared: moved };
  const fk = fields[relationshipField];
  const declared = isDict(fk) ? fk.inlineAmountField : undefined;
  return { declared: named(declared) ? declared : undefined };
}

/** [#41948] Do two objects of `objects` carry the name `name`? */
function holdsTwice(objects: readonly unknown[], name: unknown): boolean {
  return objects.filter((o) => isDict(o) && o.name === name).length > 1;
}

/**
 * [#41948] The `amountField` of the parent's field group that places
 * `child.relationshipField` (the group the served parent draws,
 * `findPlacingGroup`), or `undefined` when the stack carries no such parent or
 * group, or the group declares none.
 */
function movedAmountField(stack: Dict, parentObject: unknown, child: unknown, relationshipField: string): string | undefined {
  if (!named(parentObject) || !named(child) || !Array.isArray(stack.objects)) return undefined;
  const parentIndex = stack.objects.findIndex((o) => isDict(o) && o.name === parentObject);
  if (parentIndex === -1) return undefined;
  const site = findPlacingGroup(stack, parentObject, parentIndex, child, relationshipField);
  const value = site ? groupAt(stack, site).amountField : undefined;
  return named(value) ? value : undefined;
}

/**
 * The child column `MasterDetailForm` summed into `totalField` for a detail
 * entry that named no `amountField`, or `undefined` when this stack cannot
 * prove it. Kept as authored: `amount`. Otherwise the declared
 * `inlineAmountField` ({@link declaredInlineAmountField}), else `amount`.
 *
 * [#41948] At rest (`context.atRest`) the `amount` fallback is written only
 * where the child declares an `amount` field ({@link childDeclaresAmount}).
 *
 * [#41948] An EMPTY `amountField` beside `totalField` is not a missing one
 * here: the resolve step takes `d.amountField ?? derived.amountField`, and
 * `??` keeps `''`, so the declared `inlineAmountField` was never read, and the
 * save summed `d.amountField || 'amount'`: `amount`, on every path.
 */
function summedColumn(stack: Dict, entry: Dict, parentObject: unknown, atRest: boolean): string | undefined {
  if (entry.amountField === '' || keptAsAuthored(entry)) return 'amount';
  const resolved = declaredInlineAmountField(stack, entry, parentObject);
  if (!resolved) return undefined;
  if (resolved.declared !== undefined) return resolved.declared;
  return !atRest || childDeclaresAmount(stack, entry.childObject) ? 'amount' : undefined;
}

/**
 * [#41948] Does the child object in the stack declare a field named `amount`?
 *
 * Read only at rest, on the `amount` fallback. A stored child row can lose its
 * relationship field's `inlineAmountField` without the parent's field group
 * gaining it: a one-row read of the child (Studio's object editor) runs
 * `field-inline-grid-keys-to-placing-group` with no parent in its stack, which
 * deletes the key at rest, and the save then persists the child without it.
 * The stored pass's own object rewrite (`os migrate meta --stored --apply
 * --type object`) does the same to a child whose parent is not a stored row,
 * or whose parent's groups place no list of it: the batch answers only the
 * rows a move spans, so that child converts alone. Beside such a row, "the FK
 * declares no `inlineAmountField`" is not a proven absence, so `amount` is
 * written only where the child declares that column; elsewhere the entry stays
 * a TODO. Run the whole stored pass, pages included, before any edit or
 * rewrite of a child row; the one-row delete itself is #42392.
 */
function childDeclaresAmount(stack: Dict, childObject: unknown): boolean {
  const objects = Array.isArray(stack.objects) ? stack.objects : [];
  const child = objects.find((o): o is Dict => isDict(o) && o.name === childObject);
  return !!child && isDict(child.fields) && isDict(child.fields.amount);
}

/**
 * [#41948] Is a lone empty `amountField` on a detail entry (no `totalField`)
 * the same as an absent one to `MasterDetailForm`? Where the entry is kept as
 * authored, yes: its config is the entry, and `''` and absent both draw no
 * running total. Elsewhere `''` blocked the declared `inlineAmountField`
 * (`??` keeps it), so deleting it would start a running total, and with a tax
 * rate the tax stack, that was never drawn. Proven absent only where the
 * stack carries the child, its relationship field can be named, no extension
 * touches it, it declares no `inlineAmountField`, and the parent's placing
 * group declares no `amountField` ({@link declaredInlineAmountField}).
 */
function loneEmptyIsAbsent(stack: Dict, entry: Dict, parentObject: unknown): boolean {
  if (keptAsAuthored(entry)) return true;
  const resolved = declaredInlineAmountField(stack, entry, parentObject);
  return resolved !== undefined && resolved.declared === undefined;
}

/**
 * The `details[]` of one `object-master-detail-form` node, each entry resolved
 * against the objects and extensions of `reads`. Any other component comes back
 * by reference. `admits` narrows the entries to the ones a caller answers for.
 */
function convertDetails(
  component: Dict,
  path: string,
  reads: Dict,
  emit: (detail: ConversionApplication) => void,
  context: ConversionContext | undefined,
  admits: (entry: Dict, parentObject: unknown) => boolean = () => true,
): Dict {
  const properties = component.properties;
  if (component.type !== 'object-master-detail-form' || !isDict(properties) || !Array.isArray(properties.details)) return component;
  let changed = false;
  const details = (properties.details as unknown[]).map((entry, i) => {
    if (!isDict(entry) || !admits(entry, properties.objectName)) return entry;
    const at = `${path}.properties.details[${i}]`;
    if (emptyAmountField(entry)) {
      if (!loneEmptyIsAbsent(reads, entry, properties.objectName)) {
        context?.reportTodo?.({
          path: `${at}.amountField`,
          from: "''",
          reason:
            'The entry names an empty `amountField`, which the parse refuses. Its renderer kept the empty '
            + "string, so the column the parent's placing field group or the child's relationship field may "
            + 'declare was not read and no running total was drawn; deleting it could start one, and this stack '
            + 'does not prove that neither declares one. Delete `amountField` (a declared running total is then drawn), or name the '
            + 'numeric child column to sum.',
        });
        return entry;
      }
      changed = true;
      emit({ from: "''", to: '(deleted)', path: `${at}.amountField` });
      return withoutAmountField(entry);
    }
    if (!owesAmountField(entry)) return entry;
    const column = summedColumn(reads, entry, properties.objectName, context?.atRest === true);
    if (column === undefined) {
      context?.reportTodo?.({
        path: `${at}.totalField`,
        from: JSON.stringify({ totalField: entry.totalField }),
        reason:
          "The entry saves a parent total and names no `amountField`. Its renderer summed the `inlineAmountField` "
          + "the child's relationship field declares, else the child column `amount`, and this stack does not "
          + 'carry the child object, its relationship field cannot be named, an extension of the child adds '
          + 'or replaces that field, or, read at rest, that field declares no `inlineAmountField` and the child '
          + 'declares no `amount` field (a stored child re-saved after a one-row read may have lost the key), '
          + 'so the column is not proven. '
          + 'Set `amountField` to the numeric child column to sum, or delete `totalField`.',
      });
      return entry;
    }
    changed = true;
    emit({ from: JSON.stringify(entry.amountField ?? '(omitted)'), to: JSON.stringify(column), path: `${at}.amountField` });
    return { ...entry, amountField: column };
  });
  if (!changed) return component;
  return { ...component, properties: { ...properties, details } };
}

/**
 * [#47556] An app of several packages at rest (`packages[]`): the detail
 * entries whose child or parent object a SISTER package of the page's defines,
 * resolved against the whole app by the same rules. Runs on the definition
 * root and writes the page in its own body, nowhere else; each body's own pass
 * converts the rest. An entry the app does not prove either is left to that
 * pass, which reports it. `record:line_items` reads no object, so no node of it
 * is answered here.
 *
 * The child's `inlineAmountField` is read before
 * `field-inline-grid-keys-to-placing-group` takes it off, and where it already
 * stands on the parent's placing group, in whichever package holds that group,
 * it is read there ({@link declaredInlineAmountField}).
 */
function convertWithinApp(stack: Dict, emit: (detail: ConversionApplication) => void, context: ConversionContext): Dict {
  const bodies = packageBodiesOf(stack);
  if (bodies.length === 0) return stack;
  const app = readApp(bodies);
  const inSister = (name: unknown, body: number): boolean => {
    const at = app.indexOf(name);
    return at !== -1 && app.where('objects', at).body !== body;
  };
  const after = bodies.map((body, at) => body && mapPageComponents(body, (component, path) =>
    convertDetails(component, path, app.stack, inPackage(at, emit), { atRest: context.atRest }, (entry, parentObject) =>
      inSister(entry.childObject, at) || inSister(parentObject, at))));
  return withPackageBodies(stack, bodies, after);
}

/**
 * A master-detail entry that saves a parent total (`totalField`) with no
 * `amountField` gets the child column its renderer summed written as its
 * `amountField` (protocol 19, #41466: maintainer choice B under ruling
 * 7720512413, 「元数据明确写了合计的才合计」).
 *
 * `totalField` names the PARENT field the sum is saved to, `amountField` the
 * CHILD column summed. Both renderers filled a missing `amountField` with the
 * child column named `amount`, a column chosen by its name: a child with no such
 * column saved 0 to the parent. From protocol 19 the component's own schema
 * refuses `totalField` without `amountField` on both entries
 * (`dependentRequired`, `ui/component.zod.ts`) and the
 * renderers read `amountField` alone. This entry writes the column each one
 * summed, so the saved total and the running total stay what they were.
 *
 * **Reach: page components** ({@link mapPageComponents}, every position):
 *
 *  - a `record:line_items` node's `properties`. `LineItemsPanel` summed
 *    `amount`, always: it reads no relationship declaration. Lossless.
 *  - each `object-master-detail-form` `details[]` entry. `MasterDetailForm`
 *    summed `amount` on an entry it kept as authored, and on every other one
 *    the `inlineAmountField` the child's relationship field declares, else
 *    `amount` (see {@link summedColumn}). Written where the stack proves it,
 *    so lossless there.
 *
 * **Deliberately narrow.** A detail entry whose column depends on a child
 * object this stack does not carry (a stored page row carries the stored
 * object rows beside it, never a code-defined object; a package of an app at
 * rest is read with its sister packages, {@link convertWithinApp}), whose relationship
 * field cannot be named, or whose relationship an extension
 * of the child in the stack adds or replaces, or, at rest, whose FK declares
 * no `inlineAmountField` and whose child declares no `amount` field, is NOT
 * converted: it is
 * reported through `context.reportTodo`, and the form saves no total until the
 * author names the column, unless the parent's field group that places the
 * lines names one (`amountField`), which the form takes. The refusal with the prescription stands only where
 * the component's own schema is applied (`validateComponentProps`,
 * `@objectstack/lint`, which `os validate` runs). The parse of a definition or
 * a page takes `properties` as an open record and accepts the entry, and so
 * does the marketplace install door, so the start log names it
 * (`unprovenTotals`, `@objectstack/metadata-core`). Writing `amount` there would
 * move a total that summed a declared `inlineAmountField` onto a column chosen
 * by its name, which is the defect this retires. The React `ObjectForm`
 * block's `subforms` prop is JSX in a page's source, no stack collection, and
 * is not walked; `@objectstack/lint`'s react-page props check refuses a static
 * entry there that sets `totalField` without `amountField`.
 *
 * [#41948] The parse also refuses an empty `amountField`: it names no column.
 * On a `record:line_items` node it reads as absent, so beside `totalField` it
 * is the case above and alone it is deleted. On a detail entry
 * `MasterDetailForm` keeps it (`??`): beside `totalField` the save summed
 * `amount` on every path, so `amount` is written; alone it is deleted only
 * where the entry is kept as authored or the stack proves the relationship
 * field declares no `inlineAmountField` ({@link loneEmptyIsAbsent}), else it
 * is reported as a TODO and left for the author.
 *
 * **Retired from the load path from day one**: a live author meets the parse's
 * prescription; stored rows, built artifacts and `os migrate meta --from 19.0`
 * replay it. Idempotent by construction: a converted entry names
 * `amountField`, which this transform never touches.
 */
const masterDetailAmountFieldDefaulted: MetadataConversion = {
  id: 'master-detail-amount-field-defaulted',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface: 'page.component.record:line_items.amountField / page.component.object-master-detail-form.details[].amountField',
  summary:
    'a `record:line_items` or `object-master-detail-form` detail entry that sets `totalField` with no '
    + '`amountField` gets the child column its renderer summed written as `amountField` (`amount`, or on a '
    + "detail entry the `amountField` of the parent's placing field group, else the `inlineAmountField` the "
    + "child's relationship field declares, else `amount`, which a stored row gets only where the child declares "
    + 'that field), so the saved and running totals are unchanged; `totalField` alone is refused from protocol 19, as nothing is summed for its name. '
    + 'A detail entry whose column this stack cannot prove is left for the author. An empty `amountField` beside '
    + '`totalField` is written `amount`, the column summed for it; alone it is deleted where it reads as absent '
    + '(a `record:line_items` node, or a detail entry whose stack proves no `inlineAmountField` is resolved in its '
    + 'place), else left for the author',
  apply(input, emit, context) {
    const stack = context?.atRest === true ? convertWithinApp(input, emit, context) : input;
    return mapPageComponents(stack, (component, path) => {
      const properties = component.properties;
      if (!isDict(properties)) return component;

      if (component.type === 'record:line_items') {
        if (emptyAmountField(properties)) {
          emit({ from: "''", to: '(deleted)', path: `${path}.properties.amountField` });
          return { ...component, properties: withoutAmountField(properties) };
        }
        if (!owesAmountField(properties)) return component;
        emit({ from: JSON.stringify(properties.amountField ?? '(omitted)'), to: "'amount'", path: `${path}.properties.amountField` });
        return { ...component, properties: { ...properties, amountField: 'amount' } };
      }

      return convertDetails(component, path, stack, emit, context);
    });
  },
  fixture: {
    before: {
      objects: [
        {
          name: 'mdaf_order_line',
          fields: {
            order: { type: 'master_detail', reference: 'mdaf_order', inlineAmountField: 'line_total' },
            line_total: { type: 'currency' },
          },
        },
        {
          name: 'mdaf_order_fee',
          fields: { order: { type: 'lookup', reference: 'mdaf_order' }, amount: { type: 'currency' } },
        },
      ],
      pages: [
        {
          name: 'mdaf_order_desk',
          regions: [
            {
              name: 'main',
              components: [
                // `record:line_items` summed `amount`: converted.
                {
                  type: 'record:line_items',
                  properties: {
                    childObject: 'mdaf_order_line',
                    relationshipField: 'order',
                    columns: [{ name: 'product' }],
                    totalField: 'total_amount',
                  },
                },
                // Names its column already, or saves no parent total: untouched.
                {
                  type: 'record:line_items',
                  properties: {
                    childObject: 'mdaf_order_line',
                    relationshipField: 'order',
                    columns: [{ name: 'product' }],
                    amountField: 'line_total',
                    totalField: 'total_amount',
                  },
                },
                {
                  type: 'record:line_items',
                  properties: { childObject: 'mdaf_order_line', relationshipField: 'order', columns: [{ name: 'product' }] },
                },
                {
                  type: 'object-master-detail-form',
                  properties: {
                    objectName: 'mdaf_order',
                    details: [
                      // Kept as authored (FK + every column typed): summed `amount`.
                      {
                        childObject: 'mdaf_order_line',
                        relationshipField: 'order',
                        columns: [{ name: 'line_total', type: 'currency' }],
                        totalField: 'total_amount',
                      },
                      // Resolved: the FK is found by `reference` and declares `inlineAmountField`.
                      { childObject: 'mdaf_order_line', totalField: 'total_amount' },
                      // Resolved: the authored FK declares no `inlineAmountField`, so `amount`.
                      { childObject: 'mdaf_order_fee', relationshipField: 'order', totalField: 'fee_total' },
                      // The child object is not in this stack: not proven, left for the author (a TODO).
                      { childObject: 'mdaf_order_note', totalField: 'note_total' },
                      // Names its column already: untouched.
                      { childObject: 'mdaf_order_line', amountField: 'line_total', totalField: 'total_amount' },
                    ],
                  },
                },
                // The nested position: a block inside a card's `children` is still a component.
                {
                  type: 'page:card',
                  properties: {
                    children: [
                      {
                        type: 'record:line_items',
                        properties: {
                          childObject: 'mdaf_order_fee',
                          relationshipField: 'order',
                          columns: [{ name: 'amount' }],
                          totalField: 'fee_total',
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    after: {
      objects: [
        {
          name: 'mdaf_order_line',
          fields: {
            order: { type: 'master_detail', reference: 'mdaf_order', inlineAmountField: 'line_total' },
            line_total: { type: 'currency' },
          },
        },
        {
          name: 'mdaf_order_fee',
          fields: { order: { type: 'lookup', reference: 'mdaf_order' }, amount: { type: 'currency' } },
        },
      ],
      pages: [
        {
          name: 'mdaf_order_desk',
          regions: [
            {
              name: 'main',
              components: [
                {
                  type: 'record:line_items',
                  properties: {
                    childObject: 'mdaf_order_line',
                    relationshipField: 'order',
                    columns: [{ name: 'product' }],
                    totalField: 'total_amount',
                    amountField: 'amount',
                  },
                },
                {
                  type: 'record:line_items',
                  properties: {
                    childObject: 'mdaf_order_line',
                    relationshipField: 'order',
                    columns: [{ name: 'product' }],
                    amountField: 'line_total',
                    totalField: 'total_amount',
                  },
                },
                {
                  type: 'record:line_items',
                  properties: { childObject: 'mdaf_order_line', relationshipField: 'order', columns: [{ name: 'product' }] },
                },
                {
                  type: 'object-master-detail-form',
                  properties: {
                    objectName: 'mdaf_order',
                    details: [
                      {
                        childObject: 'mdaf_order_line',
                        relationshipField: 'order',
                        columns: [{ name: 'line_total', type: 'currency' }],
                        totalField: 'total_amount',
                        amountField: 'amount',
                      },
                      { childObject: 'mdaf_order_line', totalField: 'total_amount', amountField: 'line_total' },
                      { childObject: 'mdaf_order_fee', relationshipField: 'order', totalField: 'fee_total', amountField: 'amount' },
                      { childObject: 'mdaf_order_note', totalField: 'note_total' },
                      { childObject: 'mdaf_order_line', amountField: 'line_total', totalField: 'total_amount' },
                    ],
                  },
                },
                {
                  type: 'page:card',
                  properties: {
                    children: [
                      {
                        type: 'record:line_items',
                        properties: {
                          childObject: 'mdaf_order_fee',
                          relationshipField: 'order',
                          columns: [{ name: 'amount' }],
                          totalField: 'fee_total',
                          amountField: 'amount',
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    // One per converted entry: the first `record:line_items`, three detail
    // entries and the nested `record:line_items`. The unproven detail entry
    // is a TODO, never a notice.
    expectedNotices: 5,
  },
};

export { masterDetailAmountFieldDefaulted };
