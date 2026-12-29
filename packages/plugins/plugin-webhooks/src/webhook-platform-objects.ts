// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a webhook sends of a PLATFORM object: one that names it sends its
 * records without what the platform restricts, and one without an object sends
 * app records only.
 *
 * "Platform object" is the declaration the registry already carries, read
 * through the one spelling of that test (`isPlatformObjectSchema`,
 * `@objectstack/spec/data`), or a name with a platform prefix
 * (`hasPlatformObjectPrefix`, `@objectstack/spec/system`), never a list of
 * names kept here. An app's own object with such a prefix counts as one. "Restricted" is the declaration's own `requiredPermissions`
 * (ADR-0066 D3), on the column or on the object as a whole. All of it is read
 * when the event is matched, so an object or a column a later release adds is
 * covered the day it is declared.
 */

import { isPlatformObjectSchema } from '@objectstack/spec/data';
import { hasPlatformObjectPrefix } from '@objectstack/spec/system';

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

/** Whether `objectName` is a platform object: by its schema, or by a platform prefix, which needs none. */
export function isPlatformObject(engine: unknown, objectName: string): boolean {
  return hasPlatformObjectPrefix(objectName) || isPlatformObjectSchema(liveObjectSchema(engine, objectName));
}

function asksAPermission(required: unknown): boolean {
  return Array.isArray(required) && required.length > 0;
}

/**
 * What the platform restricts of one object's records: nothing of an app
 * object, the columns that declare `requiredPermissions`, or everything.
 *
 * Everything, when the object itself asks a permission to be read (the list
 * form, or `read` of the per-operation form), and when a platform object has no
 * schema to read, so its restrictions cannot be known.
 */
export type PlatformRestriction =
  | { readonly whole: false; readonly columns: readonly string[] }
  | { readonly whole: true; readonly because: 'object-permission' | 'no-schema' };

export function platformRestriction(engine: unknown, objectName: string): PlatformRestriction {
  if (!isPlatformObject(engine, objectName)) return { whole: false, columns: [] };
  const schema = liveObjectSchema(engine, objectName);
  if (typeof schema !== 'object' || schema === null) return { whole: true, because: 'no-schema' };
  const { requiredPermissions, fields } = schema as {
    requiredPermissions?: unknown;
    fields?: Record<string, { requiredPermissions?: unknown } | undefined>;
  };
  if (asksAPermission(requiredPermissions) || asksAPermission((requiredPermissions as { read?: unknown } | undefined)?.read)) {
    return { whole: true, because: 'object-permission' };
  }
  return {
    whole: false,
    columns: Object.entries(fields ?? {})
      .filter(([, field]) => asksAPermission(field?.requiredPermissions))
      .map(([name]) => name),
  };
}
