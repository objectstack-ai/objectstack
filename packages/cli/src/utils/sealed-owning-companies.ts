// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { OwningCompanyBackfillOptions, OwningCompanyBackfillReport } from '@objectstack/objectql';
import { SystemFieldName } from '@objectstack/spec/system';
import { runWithSealedObjects, SEALED_ROW_MOVED, type OwnBoot, type SealedRunPass, type WithSealedRows } from './sealed-object-run.js';
import { declaresSeal, type RowDriver, type SealedObjectsBoot } from './sealed-row-rewrite.js';
import { SealedRowRefused, SealedRunStopped, type WritingEngine } from './sealed-view.js';

/**
 * `os migrate owning-companies` over the app's sealed objects (`lifecycle.seal`,
 * ADR-0154 D7), through the seam of its sister commands (`./sealed-object-run.ts`).
 *
 * A record takes the company of the record it was made from, and a computed
 * value or a rule of it may read that company. So the walk is not cut into the
 * sealed objects and the rest: where it would write a sealed record, the whole
 * walk runs on the sealed objects' boot, in its own order, and each sealed
 * record is amended and written when its turn comes. One that is refused keeps
 * its empty company, and what is made from it takes the company it would have
 * had, as with any write that failed.
 *
 * A dry run stores no source, so it decides a value that reads the source's
 * company from the company stored today: `--apply` can amend a record the dry
 * run listed without one, or refuse it.
 */

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;

type HandOver = NonNullable<OwningCompanyBackfillOptions['handOver']>;

/** Run the fill with each sealed record amended before its write (see the module header). */
export function fillWithSealedRecords(run: Omit<SealedObjectsBoot, 'objects'> & {
  readonly own: OwnBoot;
  readonly candidates: readonly string[];
  /** The command's walk over every object. With `handOver`, the records it holds are written there. */
  fill(pass: SealedRunPass, handOver?: HandOver): Promise<OwningCompanyBackfillReport>;
}): Promise<WithSealedRows<OwningCompanyBackfillReport>> {
  const { fill, ...options } = run;
  return runWithSealedObjects<OwningCompanyBackfillReport>({
    ...options,
    inOneWalk: true,
    walk: (pass) => fill(pass),
    walkSealed: (pass) => fill({ ...pass, apply: !pass.rehearsal }, {
      holds: (object) => declaresSeal(pass.engine.getObject(object)),
      // The rehearsal on the command's own boot only learns which sealed objects have a record to write.
      write: async (record) => (pass.objects === undefined
        ? pass.engine.update(record.object, { id: record.recordId, [COMPANY_FIELD]: record.companyId }).then(() => true)
        : writeSealed(pass.engine, pass.objects, record)),
      ends: (error) => error instanceof SealedRunStopped,
    }),
  });
}

/** Write one sealed record its company, or on a dry run decide what would become of it. */
async function writeSealed(engine: WritingEngine, objects: readonly string[], { object, recordId, companyId, organizationId }: Parameters<HandOver['write']>[0]): Promise<boolean> {
  // Neither its table nor the seal lock was made ready for an object the rehearsal found nothing in.
  if (!objects.includes(object)) throw new Error(SEALED_ROW_MOVED);
  const [row] = await (engine.getDriverForObject(object) as RowDriver).find(object, { where: { id: recordId }, limit: 1 });
  // Filled or deleted since it was read. `expect` says it of the moment between this read and the write.
  if (row === undefined || (row[COMPANY_FIELD] ?? null) !== null) {
    throw Object.assign(new Error('the record was filled or deleted meanwhile'), { code: 'CONCURRENT_UPDATE' });
  }
  try {
    await engine.update(object, { id: recordId, [COMPANY_FIELD]: companyId }, {
      context: { isSystem: true, positions: [], permissions: [], ...(organizationId === null ? {} : { tenantId: organizationId }) },
      expect: { [COMPANY_FIELD]: null },
    });
    return true;
  } catch (error) {
    if (error instanceof SealedRowRefused) return false;
    throw error;
  }
}
