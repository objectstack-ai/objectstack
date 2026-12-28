// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a webhook sends of a PLATFORM object: one that names it sends its
 * records without the columns the platform restricts, and one without an object
 * sends app records only.
 *
 * "Platform object" is the declaration the registry already carries, read
 * through the one spelling of that test (`isPlatformObjectSchema`,
 * `@objectstack/spec/data`), never a list of names kept here. "Restricted" is
 * the column's own `requiredPermissions` (ADR-0066 D3). Both are read from the
 * live schema when the event is matched, so an object or a column a later
 * release adds is covered the day it is declared.
 *
 * A column an APP restricts with `requiredPermissions` is not cut here.
 */

import { isPlatformObjectSchema } from '@objectstack/spec/data';

/** The engine's schema reader, optional as on `IDataEngine`'s lean hosts. */
interface SchemaReader {
  getSchema?(objectName: string): unknown;
}

/** The live schema of `objectName`, or `undefined` when the engine holds none. */
export function liveObjectSchema(engine: unknown, objectName: string): unknown {
  try {
    return (engine as SchemaReader).getSchema?.(objectName);
  } catch {
    return undefined;
  }
}

/** Whether `objectName` is a platform object. With no schema to read, the reserved name decides. */
export function isPlatformObject(engine: unknown, objectName: string): boolean {
  return isPlatformObjectSchema(liveObjectSchema(engine, objectName) ?? { name: objectName });
}

/** The columns of a platform object that declare `requiredPermissions`; none for an app object. */
export function restrictedPlatformColumns(schema: unknown): string[] {
  if (!isPlatformObjectSchema(schema)) return [];
  const fields = (schema as { fields?: Record<string, { requiredPermissions?: unknown } | undefined> }).fields;
  return Object.entries(fields ?? {})
    .filter(([, field]) => Array.isArray(field?.requiredPermissions) && field.requiredPermissions.length > 0)
    .map(([name]) => name);
}
