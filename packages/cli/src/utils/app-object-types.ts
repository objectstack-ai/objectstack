// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The part of `os generate types` that types the app's own objects for hook,
 * action and job code: one row type and one write type per object, and the
 * declaration that adds them to `AppObjects` (`@objectstack/spec/data`).
 *
 * `HookContext`, `ActionContext`, `JobContext` and `ctx.api` read that map, so
 * a wrong object, field or option name in the app's code is a type error.
 */

import {
  FILE_REFERENCE_TYPES,
  MULTI_OPTION_TYPES,
  SINGLE_OPTION_TYPES,
  injectedSystemColumnDefs,
  isMultiValueField,
  referenceTargetOf,
} from '@objectstack/spec/data';

type Bag = Record<string, unknown>;

/** What the generator that owns the field-type table lends this module. */
export interface AppObjectTypesHost {
  /** The declared `FieldType` of a field; throws for one that declares none. */
  declaredType(objectName: string, fieldName: string, field: Bag): string;
  /** The stored TypeScript type of a field, its multi-value form included. */
  storedType(fieldType: string, field: Bag): string;
  /** `value` as the text of a block comment. */
  comment(value: unknown): string;
}

/** What a formula answers, by its declared `returnType`. */
const FORMULA_TYPES: Readonly<Record<string, string>> = {
  text: 'string',
  date: 'string',
  boolean: 'boolean',
  number: 'number',
  currency: 'number',
  percent: 'number',
};

/** The computed types: the platform works the value out, so no write names one. */
const COMPUTED_TYPES: ReadonlySet<string> = new Set(['formula', 'summary']);

function isBag(value: unknown): value is Bag {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function bags(value: unknown): Bag[] {
  if (Array.isArray(value)) return value.filter(isBag);
  return isBag(value) ? Object.values(value).filter(isBag) : [];
}

/** The codes of an option list, whose entries are `{ value }` or a bare code. */
function optionCodes(options: unknown): string[] {
  if (!Array.isArray(options)) return [];
  const codes = options.map((option) => (isBag(option) ? option.value : option));
  return [...new Set(codes.filter((code): code is string => typeof code === 'string'))];
}

/** Each picklist's codes, with those its extensions add. */
function picklistCodes(stack: Bag): Map<string, string[]> {
  const codes = new Map<string, string[]>();
  const add = (name: unknown, options: unknown) => {
    codes.set(String(name), [...new Set([...(codes.get(String(name)) ?? []), ...optionCodes(options)])]);
  };
  for (const picklist of bags(stack.picklists)) add(picklist.name, picklist.options);
  // An extension of a list another app owns knows only the codes it adds, so
  // that list stays open.
  for (const extension of bags(stack.picklistExtensions)) {
    if (codes.has(String(extension.extend))) add(extension.extend, extension.options);
  }
  return codes;
}

/** The fields the stack's own object extensions add to `objectName`. */
function extensionFields(stack: Bag, objectName: string): Bag {
  const added = bags(stack.objectExtensions).filter((extension) => extension.extend === objectName);
  return Object.assign({}, ...added.map((extension) => (isBag(extension.fields) ? extension.fields : {})));
}

/** `text` as a single-quoted string literal. */
function literal(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function union(names: readonly string[]): string {
  return names.map(literal).join(' | ');
}

/**
 * The lines that follow the record interfaces: per object `<Name>Row` and
 * `<Name>Write`, then the `AppObjects` declaration.
 *
 * `typeNameOf` is the name the record interface of an object already has.
 */
export function appObjectTypeLines(
  stack: Bag,
  objects: readonly Bag[],
  typeNameOf: (objectName: string) => string,
  host: AppObjectTypesHost,
): string[] {
  const picklists = picklistCodes(stack);
  const lines: string[] = [];
  const entries: string[] = [];

  /** The type a read answers for one field, and the type a write takes when it is another one. */
  const typesOf = (objectName: string, name: string, field: Bag): { read: string; write?: string } => {
    const type = host.declaredType(objectName, name, field);
    if (type === 'formula') return { read: FORMULA_TYPES[String(field.returnType)] ?? 'unknown' };
    if (type === 'json') return { read: 'any' };
    const many = isMultiValueField({ type, multiple: field.multiple === true });
    if (SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type)) {
      const codes = typeof field.picklist === 'string' ? (picklists.get(field.picklist) ?? []) : optionCodes(field.options);
      if (codes.length > 0) return { read: many ? `(${union(codes)})[]` : union(codes) };
    }
    const stored = host.storedType(type, field);
    if (FILE_REFERENCE_TYPES.has(type)) {
      // A read answers the file's name, size and address in place of its id.
      const file = 'string | Data.FileValue | Data.FileRefusedValue';
      return { read: many ? `(${file})[]` : file, write: stored };
    }
    return { read: stored };
  };

  for (const object of objects) {
    const objectName = String(object.name || 'unknown');
    const typeName = typeNameOf(objectName);
    const declared: Bag = { ...(isBag(object.fields) ? object.fields : {}), ...extensionFields(stack, objectName) };
    const fields: Bag = { ...injectedSystemColumnDefs(object), ...declared };
    const title = host.comment(object.label || typeName);

    const row: string[] = [];
    const notWritten: string[] = [];
    const write: string[] = [];
    const links: string[] = [];
    for (const [name, raw] of Object.entries(fields)) {
      if (name === 'id') continue;
      const field = isBag(raw) ? raw : {};
      const types = typesOf(objectName, name, field);
      const orNull = field.required === true ? '' : ' | null';
      if (field.label) row.push(`  /** ${host.comment(field.label)} */`);
      row.push(`  ${name}: ${types.read}${orNull};`);
      if (COMPUTED_TYPES.has(String(field.type))) notWritten.push(name);
      if (types.write !== undefined) {
        notWritten.push(name);
        write.push(`  ${name}?: ${types.write}${orNull};`);
      }
      const target = referenceTargetOf(field);
      if (target) links.push(`${name}: ${literal(target)}`);
    }

    lines.push(`/** A ${title} row as a read answers it. */`);
    lines.push(`export interface ${typeName}Row {`, '  id: string;', ...row, '}', '');
    const base = notWritten.length > 0 ? `Omit<${typeName}Row, ${union(notWritten)}>` : `${typeName}Row`;
    lines.push(`/** What a write to ${title} may name. */`);
    const heading = `export interface ${typeName}Write extends Partial<${base}> {`;
    lines.push(...(write.length > 0 ? [heading, ...write, '}'] : [`${heading}}`]), '');
    entries.push(
      `    ${objectName}: { read: ${typeName}Row; write: ${typeName}Write; links: { ${links.join('; ')} } };`,
    );
  }

  return [
    ...lines,
    '/** The app\'s objects, read by HookContext, ActionContext, JobContext and ctx.api. */',
    "declare module '@objectstack/spec/data' {",
    '  interface AppObjects {',
    ...entries,
    '  }',
    '}',
    '',
  ];
}
