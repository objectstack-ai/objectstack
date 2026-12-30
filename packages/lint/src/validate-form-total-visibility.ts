// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A document total the FORM works out, and cannot always keep right: from line
 * amounts some people may not read, or from amounts in several currencies.
 *
 * | Rule                            | Severity |
 * |---------------------------------|----------|
 * | `form-total-amount-unreadable`  | warning  |
 * | `form-total-several-currencies` | warning  |
 *
 * ## What goes wrong
 *
 * Three form entries save a parent total the browser adds up: `totalField` is
 * the PARENT field, `amountField` the CHILD column summed. A person who may not
 * read the amount is not served it, so the form cannot add it up and leaves the
 * total out of the write (`servedAmountField`, `@object-ui/plugin-form`). That
 * is right for that person and wrong for the document: the lines change, the
 * stored total does not, and everyone who reads it later reads the old one.
 *
 * The browser cannot repair it without being sent what the person may not
 * read. A roll-up `summary` field can: the engine recomputes it as the system,
 * over every line, after each line write. The maintainer's ruling: the form
 * writes no total it cannot work out, and the author is told to use a summary.
 * Advisory: the form is legal, and is right for everyone who reads the amount.
 *
 * ## Amounts in several currencies
 *
 * An amount in `currencyMode: 'record'` whose `currencyField` is a field of the
 * line itself is in the currency each line names, so two lines may be in two.
 * Their sum is an amount in neither. The server refuses that sum where it works
 * a total out itself (a roll-up at registration, an ungrouped aggregate), and
 * the form stores no total for such a document. The author is told while the
 * form is written, because the total is then empty for the very documents that
 * use what the amount declares. An amount that follows the document's currency
 * (`RELATION.CODE`), a `fixed` one and one in the home currency have one
 * currency for each document, and are not reported.
 *
 * ## Where the entries are
 *
 *  - `record:line_items` properties and `object-master-detail-form` `details[]`
 *    on a page: {@link validateFormTotalVisibility}.
 *  - `<ObjectForm subforms>` in a `kind: 'react'` page's source:
 *    `validateReactPageProps` hands each static entry of its one parse to
 *    {@link formTotalJudge}.
 *
 * ## "May not read the amount", as the runtime decides it
 *
 * Judged per permission set that lets its holder change the lines (it reads the
 * child object and may create, edit or delete its records). The set may not
 * read the amount when, for the amount or for a field its `expression` reads
 * (on the same record, through other computed fields, or one hop through a
 * reference), the set's own entry says `readable: false`, or the field's
 * `requiredPermissions` names a capability the set does not hold. The operands
 * count because the server withholds a computed field from whoever may not
 * read what it is computed from (`foldComputedFieldReads`, plugin-security).
 * A stored home amount and a stored base quantity are computed from the amount
 * or quantity that declares them (`convertedSourcesOf`), so that field counts
 * as an operand of theirs.
 *
 * A stack where no set may change the lines (they are granted elsewhere, or
 * built in Studio) is judged on `requiredPermissions` alone: the field itself
 * says that some people may not read it.
 *
 * ## Silence, never a guess
 *
 * Not judged: a parent or child object this stack does not define; a total or
 * amount field it does not declare (`validatePageFieldBindings` reports those);
 * a total the SERVER works out already (a `summary`, a `formula`, a field with
 * an `expression`). Not read: that a set grants no read of a REFERENCED object
 * the amount reads through, since a grant is additive and another set usually
 * gives it. Reads an expression makes in a way that names no field are not
 * guessed at; the ones it names are judged. Each set is judged on its own.
 */

import { analyzeRelationshipTraversals } from '@objectstack/formula';
import { referenceTargetOf } from '@objectstack/spec/data';
import { objectPermissionGrants } from '@objectstack/spec/security';
import { objectsAsServed, recordsOf } from './object-graph.js';
import { walkPageComponents } from './page-walk.js';
import { blockObjectBinding } from './validate-page-field-bindings.js';
import {
  convertedSourcesOf,
  fieldUnreadable,
  grantFor,
  missingCapabilities,
  objectUnreadable,
  objectView,
  type ObjectView,
  type Unreadable,
} from './validate-rollup-source-visibility.js';

export const FORM_TOTAL_AMOUNT_UNREADABLE = 'form-total-amount-unreadable';
export const FORM_TOTAL_SEVERAL_CURRENCIES = 'form-total-several-currencies';

type AnyRec = Record<string, unknown>;

export interface FormTotalVisibilityFinding {
  /** Always `warning` (see the module note). */
  severity: 'warning';
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `page "invoice_detail" · record:line_items`. */
  where: string;
  /** Config path of the entry's `totalField`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /** The names the user-facing sentence interpolates (`validate-form-total-visibility.user-text.ts`). */
  userTextParams: Readonly<Record<string, string>>;
}

/** One entry that saves a parent total, whichever surface it is authored on. */
export interface FormTotalEntry {
  parentObject: unknown;
  childObject: unknown;
  /** The parent field the sum is saved to. */
  totalField: unknown;
  /** The child column summed. */
  amountField: unknown;
  /** The child's reference back to the parent, when the entry names it. */
  relationshipField: unknown;
}

/** What {@link formTotalJudge} answers; the caller adds where the entry stands. */
export type FormTotalVerdict = Pick<FormTotalVisibilityFinding, 'rule' | 'message' | 'hint' | 'userTextParams'>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

const strName = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** The name a user sentence shows: the stored label when it is a non-blank string, else the API name. */
const shown = (doc: AnyRec | undefined, name: string): string =>
  typeof doc?.label === 'string' && doc.label.trim() !== '' ? doc.label : name;

/** The CEL source of a field's `expression` (string shorthand or a `cel` envelope); `undefined` otherwise. */
function expressionSource(def: AnyRec): string | undefined {
  const raw = def.expression;
  if (!isRec(raw)) return strName(raw);
  return raw.dialect === undefined || raw.dialect === 'cel' ? strName(raw.source) : undefined;
}

/** The line's own code field, when the amount is in the currency each line names. */
function lineCurrencyField(amount: AnyRec): string | undefined {
  const config = isRec(amount.currencyConfig) ? amount.currencyConfig : undefined;
  const code = config?.currencyMode === 'record' ? strName(config.currencyField) : undefined;
  return code?.includes('.') ? undefined : code;
}

/** The capabilities an object's per-operation gate asks for one write, beside the read gate. */
function writeCapabilities(child: ObjectView, operation: 'create' | 'update' | 'delete'): string[] {
  const required = child.def.requiredPermissions;
  const listed = isRec(required) ? required[operation] : undefined;
  return Array.isArray(listed) ? listed.filter((c): c is string => typeof c === 'string') : [];
}

/** May a holder of `set` change the child's records on the form: read them, and create, edit or delete one? */
function changesLines(set: AnyRec, child: ObjectView): boolean {
  if (objectUnreadable(set, child)) return false;
  const grant = grantFor(set, child.name, child.isPrivate);
  return ([['allowCreate', 'create'], ['allowEdit', 'update'], ['allowDeleteOwn', 'delete']] as const).some(
    ([verb, operation]) =>
      objectPermissionGrants(grant, verb) && missingCapabilities(set, writeCapabilities(child, operation)).length === 0,
  );
}

/** The field that keeps the amount from a set, and the gate that does it. */
interface WithheldBy {
  object: string;
  field: string;
  gate: Unreadable;
}

/**
 * The first field that keeps `objectName.fieldName` from a holder of `set`: the
 * field itself, else one it is computed from (see the module note), or
 * `undefined` when the set may read them all.
 */
function withheldBy(
  set: AnyRec,
  objects: ReadonlyMap<string, ObjectView>,
  objectName: string,
  fieldName: string,
  seen: Set<string> = new Set(),
): WithheldBy | undefined {
  const obj = objects.get(objectName);
  const def = obj?.fields.get(fieldName);
  const key = `${objectName}.${fieldName}`;
  if (!obj || !def || seen.has(key)) return undefined;
  seen.add(key);
  const gate = fieldUnreadable(set, obj, fieldName);
  if (gate) return { object: objectName, field: fieldName, gate };
  // The amount or quantity a stored home amount or base quantity converts.
  for (const field of convertedSourcesOf(obj.fields).get(fieldName) ?? []) {
    const found = withheldBy(set, objects, objectName, field, seen);
    if (found) return found;
  }
  const source = expressionSource(def);
  const reads = source === undefined ? null : analyzeRelationshipTraversals(source, 'record');
  if (!reads) return undefined;
  for (const field of [...reads.bareFields, ...reads.traversals.keys()]) {
    const found = withheldBy(set, objects, objectName, field, seen);
    if (found) return found;
  }
  for (const [reference, leaves] of reads.traversals) {
    const target = referenceTargetOf(obj.fields.get(reference));
    if (!target) continue;
    for (const leaf of leaves) {
      const found = withheldBy(set, objects, target, leaf, seen);
      if (found) return found;
    }
  }
  return undefined;
}

/** `"a"`, `"a" and "b"`, `"a", "b" and "c"`. */
function quotedList(names: readonly string[]): string {
  const quoted = names.map((n) => `"${n}"`);
  return quoted.length <= 1 ? quoted.join('') : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

const capabilities = (missing: readonly string[]): string =>
  `${missing.length === 1 ? 'capability' : 'capabilities'} ${quotedList(missing)}`;

/**
 * Judge entries against one stack: the objects as served, every
 * `objectExtensions` field folded in, and the stack's permission sets.
 */
export function formTotalJudge(stack: AnyRec): (entry: FormTotalEntry) => FormTotalVerdict[] {
  const objects = new Map<string, ObjectView>();
  for (const obj of objectsAsServed(stack).objects) {
    const name = strName(obj.name);
    if (name && !objects.has(name)) objects.set(name, objectView({ ...obj, name }));
  }
  const sets = recordsOf(stack.permissions);

  return (entry) => {
    const parent = objects.get(strName(entry.parentObject) ?? '');
    const child = objects.get(strName(entry.childObject) ?? '');
    const totalField = strName(entry.totalField);
    const amountField = strName(entry.amountField);
    if (!parent || !child || !totalField || !amountField) return [];
    const total = parent.fields.get(totalField);
    const amount = child.fields.get(amountField);
    if (!total || !amount) return [];
    // The server works these out itself, whoever saves.
    if (total.type === 'summary' || total.type === 'formula' || total.expression) return [];

    const totalPath = `${parent.name}.${totalField}`;
    const amountPath = `${child.name}.${amountField}`;
    const relationshipField = strName(entry.relationshipField);
    const userTextParams = {
      object: shown(parent.def, parent.name),
      total: shown(total, totalField),
      child: shown(child.def, child.name),
      amount: shown(amount, amountField),
    };
    const verdicts: FormTotalVerdict[] = [];

    const code = lineCurrencyField(amount);
    const home = isRec(amount.currencyConfig) && isRec(amount.currencyConfig.homeAmount)
      ? strName(amount.currencyConfig.homeAmount.field)
      : undefined;
    const summaryOver = (field: string): string =>
      `type: 'summary', summaryOperations: { object: '${child.name}', function: 'sum', field: '${field}'` +
      `${relationshipField ? `, relationshipField: '${relationshipField}'` : ''} }`;
    // The server refuses a roll-up of an amount in each line's own currency.
    const homeSummary = `${summaryOver(home ?? 'HOME_AMOUNT_FIELD')}, currencyConfig: { currencyMode: 'dynamic' }`;
    // A currency path starts at a master_detail, never at a lookup.
    const via = relationshipField && child.fields.get(relationshipField)?.type === 'master_detail'
      ? relationshipField
      : 'MASTER_DETAIL_FIELD';
    const likeAmount = 'Give the rate field the same field permissions as the amount; the home amount follows the amount by itself. ';
    const storeHome = `store each line's home amount (currencyConfig.homeAmount on "${amountPath}")`;
    if (code) {
      verdicts.push({
        rule: FORM_TOTAL_SEVERAL_CURRENCIES,
        message:
          `The form adds up "${amountPath}" and saves it as "${totalPath}", but each line's amount is in the currency its own ` +
          `"${code}" names. Lines in several currencies have no one total, so "${totalPath}" is left empty for them`,
        hint:
          `For one total in the organization's currency, ` +
          (home
            ? `make "${totalPath}" a roll-up of the home amount "${child.name}.${home}"`
            : `${storeHome} and make "${totalPath}" a roll-up of it`) +
          `: ${homeSummary}. ${likeAmount}` +
          `Then delete totalField from this entry. If every line is in the document's currency, let the amount and the ` +
          `total follow it instead: currencyField: '${via}.CODE_FIELD' on "${amountPath}", and currencyConfig: ` +
          `{ currencyMode: 'record', currencyField: 'CODE_FIELD' } on "${totalPath}"`,
        userTextParams,
      });
    }

    const writers = sets.filter((set) => changesLines(set, child));
    let found: WithheldBy | undefined;
    const names: string[] = [];
    for (const set of writers) {
      const withheld = withheldBy(set, objects, child.name, amountField);
      if (!withheld) continue;
      found ??= withheld;
      // One finding, one cause: the sets the first one's field is kept from.
      if (withheld.object === found.object && withheld.field === found.field) names.push(strName(set.name) ?? '(unnamed)');
    }
    // No set here may change the lines: a set that holds nothing meets every capability a field asks for.
    if (writers.length === 0) found = withheldBy({}, objects, child.name, amountField);
    if (!found) return verdicts;

    const hiddenPath = `${found.object}.${found.field}`;
    const missing = found.gate.cause === 'capability' ? found.gate.missing : [];
    const who =
      names.length === 0
        ? `a person without ${capabilities(missing)} may not read`
        : `permission set${names.length === 1 ? '' : 's'} ${quotedList(names)} may change the lines but not read`;
    const without = names.length > 0 && missing.length > 0 ? ` (it needs ${capabilities(missing)})` : '';
    const computed = hiddenPath === amountPath ? '' : `, which "${amountPath}" is computed from`;
    verdicts.push({
      rule: FORM_TOTAL_AMOUNT_UNREADABLE,
      message:
        `The form adds up "${amountPath}" and saves it as "${totalPath}", but ${who} "${hiddenPath}"${without}${computed}. ` +
        `Their save changes the lines and leaves "${totalPath}" at its old value`,
      hint:
        (amount.type === 'formula'
          ? `A formula cannot be summed, so first store "${amountPath}": give it its number type and keep the expression. `
          : '') +
        (code
          ? `Each line's amount is in its own currency, and the server refuses a roll-up of it. ` +
            (home ? `Roll up its home amount "${child.name}.${home}" instead. ` : `First ${storeHome}, and roll that up. `)
          : '') +
        `Make "${totalPath}" a roll-up, which the server works out whoever saves: ` +
        `${code ? homeSummary : summaryOver(amountField)}. ${code ? likeAmount : ''}Then delete totalField from this entry`,
      userTextParams,
    });
    return verdicts;
  };
}

/** The entries a page block saves a parent total by, each with the path of its `totalField`. */
function totalEntriesOf(
  type: string,
  props: AnyRec,
  own: string | undefined,
  inherited: string | undefined,
): Array<{ entry: FormTotalEntry; path: string }> {
  const read = (rec: AnyRec, parentObject: unknown, childObject: unknown): FormTotalEntry => ({
    parentObject,
    childObject,
    totalField: rec.totalField,
    amountField: rec.amountField,
    relationshipField: rec.relationshipField,
  });
  if (type === 'record:line_items') {
    return [{ entry: read(props, strName(props.parentObject) ?? inherited, own), path: 'totalField' }];
  }
  if (type !== 'object-master-detail-form' || !Array.isArray(props.details)) return [];
  return props.details.flatMap((detail, i) =>
    isRec(detail) ? [{ entry: read(detail, own, detail.childObject), path: `details[${i}].totalField` }] : [],
  );
}

/**
 * Warn on every page block whose saved total the form cannot always keep right.
 * Returns findings (empty = clean); never an `error`. React page sources are
 * `validateReactPageProps`'s (see the module note).
 */
export function validateFormTotalVisibility(stack: AnyRec): FormTotalVisibilityFinding[] {
  const findings: FormTotalVisibilityFinding[] = [];
  if (!isRec(stack)) return findings;
  let judge: ReturnType<typeof formTotalJudge> | undefined;

  recordsOf(stack.pages).forEach((page, i) => {
    const pageName = strName(page.name) ?? `(page ${i})`;
    for (const { component, path, inheritedObject } of walkPageComponents(page, `pages[${i}]`)) {
      const type = strName(component.type);
      if (!type || !isRec(component.properties)) continue;
      const dataSource = isRec(component.dataSource) ? component.dataSource : undefined;
      const own = blockObjectBinding(type, component.properties, dataSource)?.object;
      for (const { entry, path: at } of totalEntriesOf(type, component.properties, own, inheritedObject)) {
        if (!strName(entry.totalField)) continue;
        judge ??= formTotalJudge(stack);
        for (const verdict of judge(entry)) {
          findings.push({
            severity: 'warning',
            where: `page "${pageName}" · ${type}`,
            path: `${path}.properties.${at}`,
            ...verdict,
            userTextParams: { page: shown(page, pageName), ...verdict.userTextParams },
          });
        }
      }
    }
  });
  return findings;
}
