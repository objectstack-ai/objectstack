// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44848] The field-write check's verdict on each row of a write PREVIEW, for
 * `ObjectQL.validate()` (the import dry run), which runs no middleware. It is
 * handed to the engine with the tenant wall's (`registerWriteWallVerdict`).
 *
 * ⛔ Not a second check: the verdict is step 2.5's own
 * (`computeForbiddenFieldWrites`), over the principals the middleware's
 * prologue resolves, and the refusal is the one step 2.5 throws
 * ({@link fieldWriteRefusal}), answered with its sentence for people.
 *
 * `rows` are the caller's rows as sent: step 2.5 judges `opCtx.data`, before
 * any default is filled in.
 */

import type { PluginContext } from '@objectstack/core';
import { fieldWriteRefusal, type AuthzMiddlewareHost } from './security-plugin-authz-middleware.js';

/** A row the field-write check refuses. `field` is the first refused one; `message` names them all. */
export interface FieldWriteRowRefusal {
  readonly admitted: false;
  readonly field: string;
  readonly code: string;
  readonly message: string;
}

/**
 * Entry `i` is row `i`'s refusal, or `null` where this check refuses nothing.
 * The answer is `null` when it refuses no row, and when the write does not
 * reach it: a system context, a public form's grant, or a caller or an object
 * the middleware refuses first.
 */
export async function fieldWriteVerdict(
  this: Pick<AuthzMiddlewareHost, 'computeForbiddenFieldWrites' | 'computeQueryGuardFieldPerms' | 'extractSingleId' | 'getCallerPreImage' | 'resolveCallerPosture' | 'resolveHopWithheldFields' | 'resolveOperationPrincipals'>,
  ctx: PluginContext,
  ql: any,
  object: string,
  operation: 'insert' | 'update',
  context: any,
  rows: readonly Record<string, unknown>[],
): Promise<Array<FieldWriteRowRefusal | null> | null> {
  if (!context || typeof context !== 'object' || context.isSystem || context.publicFormGrant) return null;
  let principals: Awaited<ReturnType<AuthzMiddlewareHost['resolveOperationPrincipals']>>;
  try {
    principals = await this.resolveOperationPrincipals(operation, object, context);
  } catch {
    return null;
  }
  const { permissionSets, delegatorSets } = principals;
  const secMeta = await this.resolveCallerPosture(object, permissionSets);
  if (secMeta.unresolved) return null;

  const forbiddenOf = (data: Record<string, any> | Record<string, any>[], preImage?: () => Promise<Record<string, unknown> | null>) =>
    this.computeForbiddenFieldWrites(object, data, secMeta, permissionSets, delegatorSets, { operation, context, preImage });

  // An insert's rows are asked as one set first: a file that names no closed
  // field, the ordinary one, is asked once.
  if (operation === 'insert' && rows.length > 1 && (await forbiddenOf([...rows])).length === 0) return null;

  let readable: Record<string, { readable: boolean }> | undefined;
  const verdicts: Array<FieldWriteRowRefusal | null> = [];
  for (const row of rows) {
    const write = { object, operation, context, data: row };
    const forbidden = await forbiddenOf(
      row,
      operation === 'update' ? () => this.getCallerPreImage(write, this.extractSingleId(write)) : undefined,
    );
    if (forbidden.length === 0) {
      verdicts.push(null);
      continue;
    }
    readable ??= this.computeQueryGuardFieldPerms(
      object, secMeta, permissionSets, delegatorSets,
      await this.resolveHopWithheldFields(secMeta, context, { fallbackOnEmptySets: false }),
    );
    const refusal = fieldWriteRefusal(ctx, ql, write, forbidden, readable);
    verdicts.push({ admitted: false, field: forbidden[0]!, code: refusal.code, message: refusal.userMessage ?? refusal.message });
  }
  return verdicts.some((v) => v !== null) ? verdicts : null;
}
