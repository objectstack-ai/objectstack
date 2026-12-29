// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --from N` — the line grids that lose their total on the
 * upgrade past 19.0.
 *
 * Until 19.0 the parent's create and edit forms, and the record page's edit
 * state, summed a child column nobody had named: a computed numeric column,
 * else one with an amount-like name, else the last currency column, else the
 * last numeric one. From 19.1 a grid is totalled only where the metadata names
 * the column (`amountField`), so an app that relied on the guess loses the
 * running total, and on a parent with a `tax_rate` field the whole Subtotal /
 * Tax / Total block, while `os validate` and `os build` stay green. No
 * conversion writes the column back, because the guess was wrong as often as
 * right (it could sum quantities), so the author has to choose. This list
 * names each grid that choice is owed on, and the column 19.0 summed there: the
 * forms and the record page's edit state each made their own guess, so a grid
 * with authored columns can have lost a total on one and not the other.
 *
 * It reads the MIGRATED stack: by then the chain has moved every declared
 * total onto the parent's field group, and what is left without one is what
 * is lost.
 *
 * Bounds, each a grid this list cannot name: a child object the stack does not
 * carry (another package's), a page authored as `source`, and an overlay a
 * running environment holds.
 */

import chalk from 'chalk';
import { walkPageComponents } from '@objectstack/lint';
import { deriveInlineGridColumns, isGroupPlaceableRelationship } from '@objectstack/spec/browser-safe';

type AnyRec = Record<string, unknown>;

/** The semantic entry that announces the change; a run lists the grids exactly when it carries this notice. */
const ENTRY_ID = 'inline-grid-total-only-where-declared';

/** One line grid that 19.0 totalled by guess and 19.1 does not total. */
export interface LostGridTotalSite {
  /** Where `amountField` is to be written: `objects[0].fieldGroups[2]`, or a page's `…details[0]`; under `packages[1].manifest.` in an assembled stack. */
  at: string;
  /** What draws the grid: a field group of the parent, or a page's master-detail entry. */
  carrier: 'field-group' | 'page-detail';
  /** The object whose form holds the grid. */
  parent: string;
  /** The placing field group's `key`; absent on a page entry. */
  group?: string;
  /** The object whose rows the grid edits. */
  child: string;
  /** The child's field that points at the parent. */
  relationship: string;
  /** The child column 19.0 summed on the parent's create and edit forms; absent where they drew no total. */
  formColumn?: string;
  /** The child column 19.0 summed on the record page's edit state; absent where it drew no total, and on a page entry. */
  recordPageColumn?: string;
  /** The form drew the Subtotal / Tax / Total block (the parent has a `tax_rate` field), which goes with its total. */
  taxBlock: boolean;
}

function isRec(value: unknown): value is AnyRec {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function recordsOf(value: unknown): Array<{ entry: AnyRec; index: number }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => (isRec(entry) ? [{ entry, index }] : []));
}

const strName = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** An object's `fields` as a map, from the map form or the array form. */
function fieldMapOf(fields: unknown): Record<string, AnyRec> {
  const entries = Array.isArray(fields)
    ? fields.map((field) => [isRec(field) ? strName(field.name) : undefined, field] as const)
    : isRec(fields) ? Object.entries(fields) : [];
  const out: Record<string, AnyRec> = {};
  for (const [name, field] of entries) if (name !== undefined && isRec(field)) out[name] = field;
  return out;
}

/** Every object of the bodies by name, with the fields each extension adds: the object as served. */
function servedFields(bodies: readonly AnyRec[]): Map<string, Record<string, AnyRec>> {
  const byName = new Map<string, Record<string, AnyRec>>();
  for (const body of bodies) {
    for (const { entry } of recordsOf(body.objects)) {
      const name = strName(entry.name);
      if (name !== undefined && !byName.has(name)) byName.set(name, fieldMapOf(entry.fields));
    }
  }
  for (const body of bodies) {
    for (const { entry } of recordsOf(body.objectExtensions)) {
      const target = byName.get(strName(entry.extend) ?? '');
      if (target) Object.assign(target, fieldMapOf(entry.fields));
    }
  }
  return byName;
}

// ── The column 19.0 summed ───────────────────────────────────────────────
//
// A frozen copy of 19.0's rule (`pickAmountField` and the column typing under
// it). It describes a released version, so it never follows the renderer.

const AMOUNT_LIKE_FIELDS = ['amount', 'total', 'subtotal', 'line_total', 'line_amount', 'net_amount'];

/** The fields 19.0 left out of a derived grid by their name alone; since #46726 the derivation leaves out a `number` one only. */
const LEFT_OUT_BY_NAME = ['position', 'sort_order', 'sequence', 'line_no', 'line_number', 'sort'];

/** The grid column type 19.0 gave a child field, as far as the guess reads it. */
function numericColumnType(field: AnyRec | undefined): 'number' | 'currency' | undefined {
  if (!field) return undefined;
  let type = field.type;
  if (type === 'summary' && isRec(field.currencyConfig)
    && ['record', 'fixed', 'dynamic'].includes(String(field.currencyConfig.currencyMode ?? 'dynamic'))) {
    type = 'currency';
  } else if (type === 'formula' || type === 'summary') {
    type = field.returnType;
  }
  if (type === 'currency') return 'currency';
  return type === 'number' || type === 'percent' || type === 'slider' ? 'number' : undefined;
}

/** Does the child field carry an `expression`, bare or in its `{ dialect, source }` envelope? */
function isComputedField(field: AnyRec | undefined): boolean {
  const expression = field?.expression;
  return strName(isRec(expression) ? expression.source : expression) !== undefined;
}

/** The guess over the authored columns, or over the derived ones where none is authored. */
function guessedColumn(
  fields: Record<string, AnyRec>,
  relationship: string,
  authored: readonly AnyRec[],
): string | undefined {
  const columns: readonly AnyRec[] = authored.length > 0
    ? authored
    : deriveInlineGridColumns({ fields }, { relationshipField: relationship, exclude: LEFT_OUT_BY_NAME }).map(({ name }) => ({ name }));
  const numeric = columns.flatMap((column) => {
    const name = strName(column.name);
    if (name === undefined) return [];
    const type = column.type ?? numericColumnType(fields[name]);
    if (type !== 'number' && type !== 'currency') return [];
    // A column with its own `type` kept its own `computed`; an untyped one also took the field's.
    const computed = column.computed === true || (column.type === undefined && isComputedField(fields[name]));
    return [{ name, type, computed }];
  });
  const picked = numeric.find((column) => column.computed)
    ?? numeric.find((column) => AMOUNT_LIKE_FIELDS.includes(column.name))
    ?? numeric.filter((column) => column.type === 'currency').at(-1)
    ?? numeric.at(-1);
  return picked?.name;
}

/**
 * The column a form's grid summed. A grid that named its relationship and typed
 * every authored column was drawn as written: no guess, so no total. A field
 * group's grid always named its relationship.
 */
function formColumnOf(
  fields: Record<string, AnyRec>,
  relationship: string,
  authoredColumns: unknown,
  relationshipNamed: boolean,
): string | undefined {
  const authored = recordsOf(authoredColumns).map(({ entry }) => entry);
  if (relationshipNamed && authored.length > 0 && authored.every((column) => !!column.type)) return undefined;
  return guessedColumn(fields, relationship, authored);
}

/** The column the record page's edit state summed: it read no authored column, so always one of the derived set. */
const recordPageColumnOf = (fields: Record<string, AnyRec>, relationship: string): string | undefined =>
  guessedColumn(fields, relationship, []);

/** The child's field back to the parent, where the metadata names none: `master_detail` first, else `lookup`. */
function relationshipTo(fields: Record<string, AnyRec>, parent: string): string | undefined {
  const pointing = Object.entries(fields).filter(([, field]) => field.reference === parent);
  return (pointing.find(([, field]) => field.type === 'master_detail')
    ?? pointing.find(([, field]) => field.type === 'lookup'))?.[0];
}

/** A field group that places a child, with the path it is written at. */
interface PlacingGroup {
  at: string;
  parent: string;
  group: AnyRec;
}

/** Every field group of one body that carries a `relatedList`: an object's own, an extension's, a placed one. */
function placingGroupsOf(body: AnyRec, prefix: string): PlacingGroup[] {
  const out: PlacingGroup[] = [];
  const add = (at: string, parent: string | undefined, group: unknown) => {
    if (parent !== undefined && isRec(group) && strName(group.relatedList) !== undefined) out.push({ at, parent, group });
  };
  for (const { entry, index } of recordsOf(body.objects)) {
    for (const { entry: group, index: g } of recordsOf(entry.fieldGroups)) {
      add(`${prefix}objects[${index}].fieldGroups[${g}]`, strName(entry.name), group);
    }
  }
  for (const { entry, index } of recordsOf(body.objectExtensions)) {
    const at = `${prefix}objectExtensions[${index}]`;
    for (const { entry: group, index: g } of recordsOf(entry.fieldGroups)) {
      add(`${at}.fieldGroups[${g}]`, strName(entry.extend), group);
    }
    for (const { entry: placed, index: p } of recordsOf(entry.place)) {
      add(`${at}.place[${p}].group`, strName(entry.extend), placed.group);
    }
  }
  return out;
}

/** The relationships of a child that a group's `relatedList` (`child`, or `child.field`) places. */
function placedRelationships(group: AnyRec, parent: string, fields: Map<string, Record<string, AnyRec>>): Array<{ child: string; relationship: string }> {
  const [child = '', field] = String(group.relatedList).split('.', 2);
  return Object.entries(fields.get(child) ?? {})
    .filter(([name, def]) => (field === undefined || field === name) && def.reference === parent && isGroupPlaceableRelationship(def))
    .map(([relationship]) => ({ child, relationship }));
}

/**
 * Every line grid of the migrated stack that 19.0 totalled by guess and that
 * names no column to total, over the top level and each `packages[].manifest`
 * body of an assembled stack.
 */
export function lostGridTotalSites(migrated: AnyRec): LostGridTotalSite[] {
  const bodies: Array<{ prefix: string; body: AnyRec }> = [{ prefix: '', body: migrated }];
  for (const { entry, index } of recordsOf(migrated.packages)) {
    if (isRec(entry.manifest)) bodies.push({ prefix: `packages[${index}].manifest.`, body: entry.manifest });
  }
  const fields = servedFields(bodies.map(({ body }) => body));
  const taxBlock = (parent: string) => fields.get(parent)?.tax_rate !== undefined;

  const sites: LostGridTotalSite[] = [];
  /** `child.relationship` → a field group places it and names its column. */
  const declared = new Set<string>();

  for (const { prefix, body } of bodies) {
    for (const { at, parent, group } of placingGroupsOf(body, prefix)) {
      for (const { child, relationship } of placedRelationships(group, parent, fields)) {
        if (strName(group.amountField) !== undefined) {
          declared.add(`${child}.${relationship}`);
          continue;
        }
        const childFields = fields.get(child)!;
        const formColumn = formColumnOf(childFields, relationship, group.formColumns, true);
        const recordPageColumn = recordPageColumnOf(childFields, relationship);
        if (formColumn === undefined && recordPageColumn === undefined) continue;
        sites.push({
          at,
          carrier: 'field-group',
          parent,
          group: strName(group.key),
          child,
          relationship,
          ...(formColumn === undefined ? {} : { formColumn }),
          ...(recordPageColumn === undefined ? {} : { recordPageColumn }),
          taxBlock: formColumn !== undefined && taxBlock(parent),
        });
      }
    }
  }

  for (const { prefix, body } of bodies) {
    for (const { entry: page, index } of recordsOf(body.pages)) {
      for (const { component, path } of walkPageComponents(page, `${prefix}pages[${index}]`)) {
        if (component.type !== 'object-master-detail-form' || !isRec(component.properties)) continue;
        const parent = strName(component.properties.objectName);
        if (parent === undefined) continue;
        for (const { entry: detail, index: d } of recordsOf(component.properties.details)) {
          const child = strName(detail.childObject);
          const childFields = child === undefined ? undefined : fields.get(child);
          if (child === undefined || childFields === undefined || detail.amountField !== undefined) continue;
          const authored = strName(detail.relationshipField);
          const relationship = authored ?? relationshipTo(childFields, parent);
          // An entry that names no column takes the one on the parent's placing group.
          if (relationship === undefined || declared.has(`${child}.${relationship}`)) continue;
          const formColumn = formColumnOf(childFields, relationship, detail.columns, authored !== undefined);
          if (formColumn === undefined) continue;
          sites.push({
            at: `${path}.properties.details[${d}]`, carrier: 'page-detail', parent, child, relationship, formColumn, taxBlock: taxBlock(parent),
          });
        }
      }
    }
  }
  return sites;
}

/** The lost totals of one replay: empty when the range does not cross the change. */
export function lostGridTotals(result: { stack: unknown; todos: ReadonlyArray<{ id: string }> }): LostGridTotalSite[] {
  return isRec(result.stack) && result.todos.some((todo) => todo.id === ENTRY_ID) ? lostGridTotalSites(result.stack) : [];
}

/**
 * The lost totals, one block each: where the grid is, the column 19.0 summed,
 * and the choice. Printed after the applied edits and before the semantic
 * notices.
 */
export function printLostGridTotals(sites: readonly LostGridTotalSite[]): void {
  if (sites.length === 0) return;
  console.log(chalk.bold(chalk.yellow(
    `  ${sites.length} line grid(s) that lose their total — 19.0 summed a column it guessed, `
    + 'and from 19.1 a total is drawn only where `amountField` names one:',
  )));
  for (const site of sites) {
    const grid = site.group === undefined ? '' : `, field group '${site.group}'`;
    console.log(
      `    ${chalk.yellow('⚠')} '${site.parent}' form${grid}: lines of '${site.child}' (${site.at})`,
    );
    const { formColumn, recordPageColumn, taxBlock } = site;
    const block = taxBlock ? ', and drew Subtotal / Tax / Total under the form' : '';
    if (site.carrier === 'page-detail' || formColumn === recordPageColumn) {
      console.log(chalk.dim(`        19.0 summed '${formColumn}'${block}`));
    } else {
      if (formColumn !== undefined) console.log(chalk.dim(`        19.0 summed '${formColumn}' on the create and edit forms${block}`));
      if (recordPageColumn !== undefined) console.log(chalk.dim(`        19.0 summed '${recordPageColumn}' on the record page's edit state`));
    }
    console.log(chalk.dim(
      `        choice: add \`amountField: '${formColumn ?? recordPageColumn}'\` there to keep the total, name another numeric column, `
      + 'or leave it out for no total',
    ));
  }
  console.log('');
}
