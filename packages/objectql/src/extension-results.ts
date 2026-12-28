// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D5, ADR-0158 U7 R2] The rule of the two declarations whose results
 * the engine stores, a home amount and a base quantity, for an object
 * extension: a result is a field the extension adds itself. One column has one
 * writer.
 *
 * The extension's parse holds the fields the extension adds and judges what it
 * can see there (`packages/spec/src/data/extension-result.ts`). That the object
 * has a field of the same name already, which the fold then serves as one, only
 * the registry's fold sees: {@link noteExtensionResults}. The two projections
 * read the note ({@link extensionResultFaultOf}) and refuse the write.
 */

import { recordCurrencyFieldOf } from './validation/record-currency-code.js';

/** What is wrong with a declaration, and how to correct it where that is not to correct or delete it. */
export interface ExtensionResultFault {
  readonly fault: string;
  readonly remedy?: string;
}

interface DeclaringField {
  readonly type?: unknown;
  readonly unitConfig?: unknown;
  readonly currencyConfig?: unknown;
}
type FieldMap = Record<string, DeclaringField | null | undefined>;
type Pointers = Record<string, unknown>;

/** One declaration: where it stands, the pointers that name a result, and the ones that name what is read. */
interface ResultDeclaration {
  readonly key: 'baseQuantity' | 'homeAmount';
  readonly what: string;
  /** The declaration of a field the engine converts, by the test its plan makes. */
  of(field: DeclaringField | null | undefined): Pointers | undefined;
  readonly results: readonly string[];
  readonly reads: readonly string[];
}

const pointersOf = (config: unknown, key: ResultDeclaration['key']): Pointers | undefined => {
  const declared = (config as Record<string, unknown> | null | undefined)?.[key];
  return declared !== null && typeof declared === 'object' ? (declared as Pointers) : undefined;
};

const DECLARATIONS: readonly ResultDeclaration[] = [
  {
    key: 'baseQuantity',
    what: 'a quantity',
    of: (field) => (field?.type === 'number' && (field.unitConfig as { unitMode?: unknown } | null | undefined)?.unitMode === 'record'
      ? pointersOf(field.unitConfig, 'baseQuantity') : undefined),
    results: ['field', 'factorUsedField'],
    reads: ['factorField'],
  },
  {
    key: 'homeAmount',
    what: 'an amount',
    of: (field) => (recordCurrencyFieldOf(field) !== undefined ? pointersOf(field?.currencyConfig, 'homeAmount') : undefined),
    results: ['field', 'rateField'],
    reads: ['rateDate', 'rateFrom'],
  },
];

/** Where the registry's fold leaves, on the served object, the faults only it can see: by declaration and field. */
const EXTENSION_RESULT_FAULTS = Symbol('extensionResultFaults');

type ExtensionResultFaults = Partial<Record<ResultDeclaration['key'], ReadonlyMap<string, ExtensionResultFault>>>;

/** The fault the fold noted for the `key` declaration of `field` of a served object, if any. */
export function extensionResultFaultOf(schema: unknown, key: ResultDeclaration['key'], field: string): ExtensionResultFault | undefined {
  return (schema as { [EXTENSION_RESULT_FAULTS]?: ExtensionResultFaults } | null | undefined)?.[EXTENSION_RESULT_FAULTS]?.[key]?.get(field);
}

const isName = (value: unknown): value is string => typeof value === 'string' && value !== '';
const has = (map: object, key: string): boolean => Object.prototype.hasOwnProperty.call(map, key);

/**
 * Note on a served object each field an extension declares whose result is one
 * of the owner's fields, or which reads a result of the owner's as its input,
 * and name it once in the log (`warned` holds what was named). The owner's own
 * declaration, declared again unchanged, is no fault: one writer, as before.
 * Declared again in any other way it is one, also with no such declaration or
 * with results of the extension's own: the owner's result keeps its writer. The
 * owner is the package's definition, also under a tenant overlay that says
 * otherwise.
 *
 * Never a refusal of the extension: the object is served, and the write of that
 * field is refused. Not enumerable: no copy or serialisation of the object
 * carries the note, so a client never reads it.
 */
export function noteExtensionResults(
  served: unknown,
  extensions: ReadonlyArray<{ readonly packageId: string | undefined; readonly fields: unknown }>,
  owner: unknown,
  warned: Set<string>,
): void {
  const { name: object, fields } = (served ?? {}) as { name?: unknown; fields?: FieldMap };
  const ownFields = (owner as { fields?: FieldMap } | undefined)?.fields;
  if (!fields || !ownFields) return;
  // The last extension to declare a field is the one served.
  const declaredBy = new Map(extensions.flatMap(({ packageId, fields: added }) => Object.keys(added ?? {}).map((name) => [name, packageId] as const)));
  const noted: ExtensionResultFaults = {};
  for (const { key, what, of, results, reads } of DECLARATIONS) {
    const faults = new Map<string, ExtensionResultFault>();
    const ownResults = new Set(Object.values(ownFields).flatMap((field) => results.map((result) => of(field)?.[result])));
    for (const [name, packageId] of declaredBy) {
      const declared = of(fields[name]);
      const own = has(ownFields, name) ? of(ownFields[name]) : undefined;
      if (own && [...results, ...reads].every((pointer) => own[pointer] === declared?.[pointer])) continue;
      const result = results.find((pointer) => isName(declared?.[pointer]) && has(ownFields, declared[pointer]));
      const read = reads.find((pointer) => isName(declared?.[pointer]) && ownResults.has(declared[pointer]));
      const fault = result ? `\`${result}\` names '${String(declared![result])}', which the object declares itself`
        : read ? `\`${read}\` names '${String(declared![read])}', in which the object stores a result`
        : own ? `as the extension declares it, nothing writes '${String(own.field)}' of the object` : undefined;
      if (fault === undefined) continue;
      const remedy = own ? `It is ${what} of the object: declare its \`${key}\` and its two result fields in the extension as the object does, or change its display with \`fieldPatches\`` : undefined;
      faults.set(name, { fault, ...(remedy ? { remedy } : {}) });
      const line = `${key}|${String(object)}|${packageId ?? ''}|${name}|${fault}`;
      if (warned.has(line)) continue;
      warned.add(line);
      console.warn(
        `[Registry] The extension of object "${String(object)}"${packageId ? ` from package "${packageId}"` : ''} declares ${own ? `"${name}" again` : `\`${key}\` on "${name}"`}, `
          + `and ${fault}. Every write of "${name}" is refused. `
          + `${remedy ?? 'Add a field under another name to the extension and point at it; the object\'s own fields work as before'}.`,
      );
    }
    if (faults.size > 0) noted[key] = faults;
  }
  if (Object.keys(noted).length > 0) Object.defineProperty(served, EXTENSION_RESULT_FAULTS, { value: noted, enumerable: false, configurable: true });
}
