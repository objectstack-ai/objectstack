// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48227] The names `FieldSchema.referenceNameVisible` lets a caller see of
 * records they may not read, for a dimension that groups by such a field.
 *
 * The name is the ENGINE's answer, never a read of this package. For each id
 * the caller's own label read left without a name, one record that holds it in
 * the field is read AS THE CALLER with `expand` on that field, and the engine's
 * `serveReferenceNames` (objectql, `engine-reference-name-visible.ts`) answers
 * `{ id, name, readRefused: true }` for a target the caller is refused. Only
 * those values name anything here. An id `$expand` leaves as it is, of a record
 * that is gone, is answered as the id. The global search reads them the same way
 * (`readRefusedReferenceNames`, `@objectstack/metadata-protocol`).
 *
 * So the limits of the declaration come with the answer, unchanged: a name
 * column that field-level security keeps from the caller, or that declares a
 * `maskingRule`, is served as `Record #<id>`. And the caller must be able to
 * read a record that carries the field, which is what the declaration is about.
 * ⛔ No system-context read is made here.
 */

import type { EngineQueryOptions } from '@objectstack/spec/data';
import { isAggregateCompatibleWithFieldType, type AggregationFunction } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { FieldMetaLite } from './dimension-labels.js';

/**
 * The names of `ids`, records of `target` that `field` of `source` holds, which
 * the field's `referenceNameVisible` declaration serves this caller. `scope` is
 * the SOURCE object's own read scope and `context` the request's: the two belts
 * every label read wears.
 */
export type DeclaredReferenceNameReader = (
  source: string,
  field: string,
  target: string,
  ids: readonly unknown[],
  scope: Record<string, unknown> | undefined,
  context: ExecutionContext | undefined,
) => Promise<Map<unknown, string>>;

/** Whether a read was refused to the caller, as opposed to having failed. */
export function isReadRefusal(error: unknown): boolean {
  const { status, code } = (error ?? {}) as { status?: unknown; code?: unknown };
  return status === 403 || code === 'PERMISSION_DENIED';
}

/** What {@link createDeclaredReferenceNameReader} reads through. */
export interface DeclaredReferenceNameHost {
  fieldsOf(object: string): Record<string, FieldMetaLite> | undefined;
  /** Judges the source's read scope before it is `$and`-ed into a read. Throws for one that cannot run. */
  assertScopeRunnable(scope: Record<string, unknown> | undefined, object: string, context: ExecutionContext | undefined): void;
  aggregate(object: string, input: {
    groupBy: string[];
    aggregations: Array<{ field: string; method: AggregationFunction; alias: string }>;
    filter: Record<string, unknown>;
    context?: ExecutionContext;
  }): Promise<Record<string, unknown>[]>;
  /** The engine's record read, or `undefined` where the host has none: no name is served then. */
  recordReader(): ((object: string, query: EngineQueryOptions) => Promise<Record<string, unknown>[]>) | undefined;
  logger?: { warn?(message: string): void };
}

/** Ids one read asks for, under every driver's bound-parameter limit. */
const CHUNK = 500;
/** Point reads in flight at once, where no aggregate can pick the records. */
const PARALLEL = 10;
/** Point reads one answer makes at most. An id past it is shown as one whose field declares nothing. */
export const MAX_POINT_READS = 200;

/**
 * {@link DeclaredReferenceNameReader} over the engine. A refused read names
 * nothing, and so does one that fails, which is logged: a name is decoration,
 * and the figures stand without it.
 */
export function createDeclaredReferenceNameReader(host: DeclaredReferenceNameHost): DeclaredReferenceNameReader {
  return async (source, field, target, ids, scope, context) => {
    const names = new Map<string, string>();
    const find = host.recordReader();
    if (!find || ids.length === 0) return new Map();
    const idType = host.fieldsOf(source)?.id?.type;
    const comparable = idType === undefined || isAggregateCompatibleWithFieldType('min', idType);
    const asked = comparable ? ids : ids.slice(0, MAX_POINT_READS);
    if (asked.length < ids.length) {
      host.logger?.warn?.(
        `[Analytics] "${source}" declares an id no aggregate compares, so ${asked.length} of the ${ids.length} names "${source}.${field}" declares visible were read; the other records are shown as restricted.`,
      );
    }
    const scoped = (condition: Record<string, unknown>) => (scope ? { $and: [condition, scope] } : condition);

    /** One record of `source` per id that holds it: the least `id`, in one read, where the engine compares ids. */
    const carriersOf = async (chunk: readonly unknown[]): Promise<unknown[]> => {
      if (comparable) {
        const rows = await host.aggregate(source, {
          groupBy: [field],
          aggregations: [{ field: 'id', method: 'min', alias: 'carrier' }],
          filter: scoped({ [field]: { $in: chunk } }),
          context,
        });
        return rows.map((row) => row.carrier);
      }
      const carriers: unknown[] = [];
      for (let i = 0; i < chunk.length; i += PARALLEL) {
        const found = await Promise.all(chunk.slice(i, i + PARALLEL).map((id) =>
          find(source, { where: scoped({ [field]: id }), fields: ['id'], limit: 1, context } as EngineQueryOptions)));
        carriers.push(...found.map((rows) => rows[0]?.id));
      }
      return carriers;
    };

    try {
      host.assertScopeRunnable(scope, source, context);
      for (let i = 0; i < asked.length; i += CHUNK) {
        const carriers = (await carriersOf(asked.slice(i, i + CHUNK))).filter((id) => id != null);
        if (carriers.length === 0) continue;
        const rows = await find(source, {
          where: scoped({ id: { $in: carriers } }),
          fields: ['id', field],
          expand: { [field]: { object: target, fields: ['id'] } },
          limit: carriers.length,
          context,
        } as EngineQueryOptions);
        for (const row of rows) {
          const value = row[field] as { id?: unknown; name?: unknown; readRefused?: unknown } | null | undefined;
          if (typeof value === 'string' || typeof value === 'number') names.set(String(value), String(value));
          if (value == null || typeof value !== 'object' || value.readRefused !== true) continue;
          if (value.id != null && typeof value.name === 'string' && value.name.trim() !== '') names.set(String(value.id), value.name);
        }
      }
    } catch (error) {
      if (!isReadRefusal(error)) {
        host.logger?.warn?.(
          `[Analytics] the names "${source}.${field}" declares visible could not be read, so the records are shown as restricted: ${String((error as Error)?.message ?? error)}`,
        );
      }
    }
    return new Map(ids.flatMap((id) => {
      const name = names.get(String(id));
      return name === undefined ? [] : [[id, name] as const];
    }));
  };
}
