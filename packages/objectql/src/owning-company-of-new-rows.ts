// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44091, ADR-0117 D2] The company an insert of each of these rows would be
 * given, for a write that has to know it before it inserts: an import whose
 * match key is unique inside a company looks for the record of the row's own.
 *
 * It is the insert itself up to the mark: the row gets the insert's defaults,
 * loses what the insert would not take from this caller, and goes through
 * `stampOwningCompanies` in the insert's own context. Nothing is stored. What
 * runs between the two in an insert is not run here, because it acts: a
 * `beforeInsert` hook of the app, and an assignment rule that picks an owner.
 *
 * Unlike `owning-company-default.ts`, which answers a person, this answers the
 * platform: ⛔ hand the result to no caller. A row may name a source the caller
 * cannot read, and the company it answers with is then that record's.
 *
 * A company the row names is answered as named. Whether it is one is the
 * insert's to refuse.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SystemFieldName } from '@objectstack/spec/system';
import { insertStaticReadonlySubject } from './engine-top-level.js';
import type { ObjectQL } from './engine.js';
import { carriesOwningCompany, idOf, openTransactionOf, stampOwningCompanies } from './owning-company-stamp.js';

type Row = Record<string, unknown>;

export async function owningCompaniesOfNewRows(
  engine: ObjectQL, object: string, records: readonly Row[], context: ExecutionContext | undefined,
): Promise<Array<string | null>> {
  const schema = engine.getSchema(object);
  if (!carriesOwningCompany(schema)) return records.map(() => null);
  const nowSnap = new Date();
  const permissionResolution = engine['permissionResolution'](context);
  const permissionsFor = await engine['resolveDefaultPermissions'](object, records, context, permissionResolution);
  const rows = records.map((record) => engine['applyFieldDefaults'](object, { ...record }, context, nowSnap, permissionsFor(record)));
  const readonlySubject = context?.isSystem ? null : insertStaticReadonlySubject(schema, false, context);
  for (let i = 0; readonlySubject && i < rows.length; i++) {
    const pass = await engine['staticReadonlyCreateStrip'](object, readonlySubject, rows[i]!, records[i]!, context, {
      logger: undefined, strictReadonlyWrites: false, hookWrittenKeys: undefined, nowSnap, permissionResolution,
    });
    if (pass.error !== undefined) throw pass.error;
    rows[i] = pass.row;
  }
  const derivedOrganizationId = await engine['resolveSystemInsertOrganization'](object, context, rows);
  await stampOwningCompanies(
    {
      getObject: (name) => engine.getSchema(name),
      find: (o, q) => engine.find(o, q as never),
      transaction: openTransactionOf(engine, context),
    },
    schema,
    rows.map((row) => ({ row, organizationId: String(row[SystemFieldName.ORGANIZATION_ID] || derivedOrganizationId || '') || undefined })),
    context,
  );
  return rows.map((row) => idOf(row[SystemFieldName.OWNING_COMPANY_ID]) ?? null);
}
