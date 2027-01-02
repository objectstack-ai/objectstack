// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { strictObject } from '../shared/strict-object';
import {
  companyUniqueWithoutCompany,
  declaresOwnOwningCompanyColumn,
  isPlatformOwningCompanyColumn,
  owningCompanyColumnReserved,
  platformProvisionsStorage,
} from './injected-system-column-provenance';
import { resolveInjectedSystemColumns } from './injected-system-columns';
import { SystemFieldName } from '../system/constants/system-names';

// [ADR-0117] What an object's own document may say about the company its
// records belong to: the `owningCompany` declaration of an object and of an
// object extension, judged against their field maps at parse, the refusal of a
// field that takes the platform column's name, and the refusal of
// `unique: 'company'` where there is no such column. Declared in its own module,
// outside the `data` barrel, so the functions do not join the package's
// published exports (the `closed-states.ts` precedent).

const COLUMN = SystemFieldName.OWNING_COMPANY_ID;

const EXAMPLE = "e.g. `owningCompany: { inheritFrom: ['sales_order', 'contract'] }`";

const HISTORY =
  'A key nobody reads would be dropped silently: the object would still save, and its records would belong to a '
  + 'company the author did not mean.';

/** `ObjectSchema.owningCompany`. Read by the insert: `@objectstack/objectql`'s `owning-company-stamp.ts`. */
export const OBJECT_OWNING_COMPANY_SCHEMA = strictObject({
  surface: '`owningCompany`',
  history: HISTORY,
  aliases: { inherit: 'inheritFrom', from: 'inheritFrom', sources: 'inheritFrom', source: 'inheritFrom' },
}, {
  inheritFrom: z.array(z.string().min(1)).min(1).describe(
    'The lookup fields of this object whose record gives a record its company, in the order they are asked. '
    + 'The first one that is filled and whose record has a company answers.',
  ),
});

/** `ObjectExtensionSchema.owningCompany`: the lookups an extension adds to the extended object's list. */
export const EXTENSION_OWNING_COMPANY_SCHEMA = strictObject({
  surface: 'this extension\'s `owningCompany`',
  history: HISTORY,
  aliases: { inherit: 'inheritFrom', from: 'inheritFrom', sources: 'inheritFrom', source: 'inheritFrom' },
}, {
  inheritFrom: z.array(strictObject({
    surface: 'this `inheritFrom` entry',
    history: 'A key nobody reads would be dropped silently: the lookup would still be asked, in another place of the order.',
    aliases: { name: 'field', fieldName: 'field', lookup: 'field' },
  }, {
    field: z.string().min(1).describe('A single-value lookup this extension adds: a key of its own `fields`.'),
    after: z.string().min(1).optional().describe('Ask it right after this lookup of the list.'),
    before: z.string().min(1).optional().describe('Ask it right before this lookup of the list. Write `after` or `before`, not both.'),
  })).min(1).describe('The lookups this extension adds to the list, each with its place. With neither `after` nor `before` it is asked last.'),
});

type FieldMap = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fieldMapOf(fields: unknown): FieldMap {
  return isRecord(fields) ? fields : {};
}

/** What keeps `fields[name]` from being a source, as the end of a sentence; `undefined` when it is a single-value lookup. */
function sourceBreach(fields: FieldMap, name: string, whose: string): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(fields, name)) return `${whose} declares no field \`${name}\``;
  const def = fields[name];
  const type = isRecord(def) ? def.type : undefined;
  if (type !== 'lookup') return `\`${name}\` is a \`${String(type)}\` field`;
  return (def as { multiple?: unknown }).multiple === true ? `\`${name}\` is a \`multiple: true\` lookup` : undefined;
}

/** Refuse, at the field, an object's own column under the platform's name ({@link declaresOwnOwningCompanyColumn}). */
export function refuseOwnOwningCompanyColumn(object: { name?: unknown }, ctx: z.RefinementCtx): void {
  if (!declaresOwnOwningCompanyColumn(object)) return;
  ctx.addIssue({
    code: 'custom',
    path: ['fields', COLUMN],
    message: owningCompanyColumnReserved(`Object \`${String(object.name ?? '<unnamed>')}\``),
  });
}

/** Refuse, at each declaration, `unique: 'company'` on an object without the column ({@link companyUniqueWithoutCompany}). */
export function refuseCompanyUniqueWithoutCompany(object: { name?: unknown }, ctx: z.RefinementCtx): void {
  for (const { path, message } of companyUniqueWithoutCompany(object)) {
    ctx.addIssue({ code: 'custom', path: [...path], message });
  }
}

/**
 * [ADR-0117] `owningCompany.inheritFrom` names, in order, the lookups of
 * THIS object whose record gives a record its company. The engine reads it
 * at insert, and again when an update gives an owner to a record that has no company, so a name it cannot follow would parse and give nothing (ADR-0049:
 * declared = enforced). Refused, one located issue each, judged against the
 * AUTHORED field map:
 *
 *  - at `['owningCompany']`: an object whose records get no company from
 *    the platform: `ownership` other than `user`, a table the platform manages,
 *    an `external` object;
 *  - at `['owningCompany', 'inheritFrom', <i>]`: a name that is no field of
 *    the object, or is not a single-value `lookup`; also what removing or
 *    retyping a listed field leaves;
 *  - at the same place: a name the list repeats.
 *
 * Not judged here: whether the object a lookup points at has a company to give.
 * It may be another package's, and one that has none just leaves the next line
 * to answer.
 */
export function refuseDishonestInheritFrom(
  object: { name?: unknown; fields?: unknown; owningCompany?: unknown },
  ctx: z.RefinementCtx,
): void {
  const declared = object.owningCompany;
  if (!isRecord(declared) || !Array.isArray(declared.inheritFrom)) return;
  const objectName = `\`${String(object.name ?? '<unnamed>')}\``;
  if (!resolveInjectedSystemColumns(object).owningCompany || !platformProvisionsStorage(object)) {
    ctx.addIssue({
      code: 'custom',
      path: ['owningCompany'],
      message:
        `Object ${objectName} declares \`owningCompany\`, but the platform writes no company on its records: it does `
        + "so where a record has a user owner (`ownership: 'user'`, the default) and the platform stores the table. "
        + 'Remove the key, or make the records user-owned.',
    });
    return;
  }
  const fields = fieldMapOf(object.fields);
  const seen = new Set<unknown>();
  declared.inheritFrom.forEach((name: unknown, i: number) => {
    if (typeof name !== 'string') return;
    const path = ['owningCompany', 'inheritFrom', i];
    if (seen.has(name)) {
      ctx.addIssue({ code: 'custom', path, message: `Object ${objectName} lists \`${name}\` twice in \`owningCompany.inheritFrom\`. List each lookup once.` });
      return;
    }
    seen.add(name);
    const breach = sourceBreach(fields, name, 'the object');
    if (breach === undefined) return;
    ctx.addIssue({
      code: 'custom',
      path,
      message:
        `Object ${objectName} lists \`${name}\` in \`owningCompany.inheritFrom\`, but ${breach}. Each entry names a `
        + 'single-value `lookup` field of this object, the ones tried first standing first; a listed field cannot be '
        + `removed or retyped while the list names it (${EXAMPLE}).`,
    });
  });
}

/**
 * The extension's half: an extension adds a lookup of its OWN to the extended
 * object's list, at a place in the order. Refused: an entry naming a field the
 * extension does not add or that is not a single-value `lookup`, an entry
 * written twice, both anchors, an entry anchored at itself, and a field that
 * takes the platform column's name. Whether the extended object lists the
 * anchor is known at the registry fold, which puts an entry whose anchor nobody
 * lists at the end and names it.
 */
export function refuseDishonestExtensionInheritFrom(
  extension: { extend?: unknown; fields?: unknown; owningCompany?: unknown },
  ctx: z.RefinementCtx,
): void {
  const target = `\`${String(extension.extend ?? '<unnamed>')}\``;
  const fields = fieldMapOf(extension.fields);
  if (Object.prototype.hasOwnProperty.call(fields, COLUMN) && !isPlatformOwningCompanyColumn(fields[COLUMN])) {
    ctx.addIssue({
      code: 'custom',
      path: ['fields', COLUMN],
      message:
        `The extension of object ${target} declares a field named \`${COLUMN}\`. On an object whose records have a user `
        + 'owner, the platform writes the company of each record in the column of that name, and an extension does not say '
        + 'which ownership the object it extends has, so no extension can declare it. Rename the field (for example '
        + '`selling_company`) and copy its data.',
    });
  }
  const declared = extension.owningCompany;
  if (!isRecord(declared) || !Array.isArray(declared.inheritFrom)) return;
  const seen = new Set<unknown>();
  declared.inheritFrom.forEach((entry: unknown, i: number) => {
    if (!isRecord(entry) || typeof entry.field !== 'string') return;
    const name = entry.field;
    const at = (key: string): Array<string | number> => ['owningCompany', 'inheritFrom', i, key];
    const refuse = (key: string, message: string): void => ctx.addIssue({ code: 'custom', path: at(key), message });
    if (entry.after !== undefined && entry.before !== undefined) {
      refuse('before', 'An entry writes `after` or `before`, not both: name the one lookup it sits next to.');
    }
    if (entry.after === name || entry.before === name) {
      refuse(entry.after === name ? 'after' : 'before', `\`${name}\` is placed next to itself: name another lookup of the list, or leave the anchor out for the end.`);
    }
    if (seen.has(name)) {
      refuse('field', `\`${name}\` is listed twice in this extension's \`owningCompany.inheritFrom\`. List each lookup once.`);
      return;
    }
    seen.add(name);
    const breach = sourceBreach(fields, name, 'this extension');
    if (breach !== undefined) {
      refuse('field', `The extension of object ${target} lists \`${name}\` in \`owningCompany.inheritFrom\`, but ${breach}. `
        + 'An extension adds only a single-value `lookup` field of its own `fields` to the list.');
    }
  });
}
