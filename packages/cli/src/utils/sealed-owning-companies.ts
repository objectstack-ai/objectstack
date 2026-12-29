// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { OwningCompanyBackfillFailure, OwningCompanyBackfillOptions, OwningCompanyBackfillReport } from '@objectstack/objectql';
import { SystemFieldName } from '@objectstack/spec/system';
import { isSummaryRecomputeRefusal } from '@objectstack/types';
import {
  runWithSealedObjects, SEALED_ROW_MOVED, type OwnBoot, type SealedRunPass, type WithSealedRows,
} from './sealed-object-run.js';
import { declaresSeal, type RowDriver, type SealedObjectsBoot } from './sealed-row-rewrite.js';
import type { WritingEngine } from './sealed-view.js';

/**
 * `os migrate owning-companies` over the app's sealed objects (`lifecycle.seal`,
 * ADR-0154 D7), through the seam of its sister commands (`./sealed-object-run.ts`).
 *
 * A record takes the company of the record it was made from, so the walk cannot
 * be cut into the sealed objects and the rest. It decides every record in one
 * pass and hands the sealed ones over with their company. They are written
 * first, one by one, each after its amendment. Then the walk writes the others;
 * a sealed record that was refused keeps its empty company, and what is made
 * from it takes the company it would have had, as with any write that failed.
 */

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;

type HandOver = NonNullable<OwningCompanyBackfillOptions['handOver']>;
type SealedRecord = Parameters<HandOver['take']>[0];
/** What became of the sealed records, by {@link keyOf}. */
interface Written { readonly outcomes: Map<string, 'written' | 'changedMeanwhile' | 'failed'>; readonly failures: OwningCompanyBackfillFailure[] }

const keyOf = (object: string, recordId: string): string => `${object}\n${recordId}`;
const codeOf = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

/** Run the fill with the sealed records written apart (see the module header). */
export function fillWithSealedRecords(run: Omit<SealedObjectsBoot, 'objects'> & {
  readonly own: OwnBoot;
  readonly candidates: readonly string[];
  /** The command's walk over every object. With `handOver`, the records it holds are decided and not written. */
  fill(pass: SealedRunPass, handOver?: HandOver): Promise<OwningCompanyBackfillReport>;
}): Promise<WithSealedRows<OwningCompanyBackfillReport>> {
  const { fill, ...options } = run;
  const sealedIn = (pass: SealedRunPass) => (object: string): boolean => declaresSeal(pass.engine.getObject(object));
  const handed: SealedRecord[] = [];
  let decided: OwningCompanyBackfillReport;
  return runWithSealedObjects<OwningCompanyBackfillReport, Written>({
    ...options,
    walk: (pass) => fill(pass),
    async walkSealed(pass) {
      if (pass.objects !== undefined) return writeSealed(pass, handed, options.warn);
      decided = await fill({ ...pass, apply: false }, { holds: sealedIn(pass), take: (record) => { handed.push(record); } });
      for (const { object, recordId, companyId } of handed) await pass.engine.update(object, { id: recordId, [COMPANY_FIELD]: companyId });
      return { outcomes: new Map(), failures: [] };
    },
    async finish(pass, { outcomes, failures: met }, refused) {
      const failures = met.filter(({ object, recordId }) => !refused.some((row) => row.object === object && row.recordId === recordId));
      const known = new Set(handed.map(({ object, recordId }) => keyOf(object, recordId)));
      const rest = await fill(pass, !pass.apply ? undefined : {
        holds: sealedIn(pass),
        take: ({ object, recordId }) => {
          if (!known.has(keyOf(object, recordId))) failures.push({ object, recordId, error: SEALED_ROW_MOVED });
        },
      });
      const failed = new Set(failures.map(({ object, recordId }) => keyOf(object, recordId)));
      const count = (organizationId: string | null, object: string, is: (key: string) => boolean): number =>
        handed.filter((record) => record.object === object && record.organizationId === organizationId && is(keyOf(object, record.recordId))).length;
      return joinSealed(decided, rest, new Set(handed.map(({ object }) => object)), failures, (organizationId, object) => ({
        written: count(organizationId, object, (key) => outcomes.get(key) === 'written'),
        changedMeanwhile: count(organizationId, object, (key) => outcomes.get(key) === 'changedMeanwhile'),
        failed: count(organizationId, object, (key) => failed.has(key)),
      }));
    },
  });
}

/** Write each sealed record its company, or on a dry run decide what would become of it. */
async function writeSealed(pass: SealedRunPass, handed: readonly SealedRecord[], warn: (line: string) => void): Promise<Written> {
  const engine: WritingEngine = pass.engine;
  const outcomes: Written['outcomes'] = new Map();
  const failures: OwningCompanyBackfillFailure[] = [];
  for (const { object, recordId, companyId, organizationId } of handed) {
    const key = keyOf(object, recordId);
    const driver = engine.getDriverForObject(object) as RowDriver;
    const isEmpty = async (): Promise<boolean> => {
      const [row] = await driver.find(object, { where: { id: recordId }, limit: 1 });
      return row !== undefined && (row[COMPANY_FIELD] ?? null) === null;
    };
    try {
      // Filled or deleted since it was decided. `expect` says it of the moment between this read and the write.
      if (!(await isEmpty())) {
        outcomes.set(key, 'changedMeanwhile');
        continue;
      }
      await engine.update(object, { id: recordId, [COMPANY_FIELD]: companyId }, {
        context: { isSystem: true, positions: [], permissions: [], ...(organizationId === null ? {} : { tenantId: organizationId }) },
        expect: { [COMPANY_FIELD]: null },
      });
      if (!pass.rehearsal) outcomes.set(key, 'written');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isSummaryRecomputeRefusal(error)) {
        // The record is stored; a roll-up above it is not recomputed.
        warn(`${object} ${recordId}: ${message}`);
        outcomes.set(key, 'written');
      } else if (codeOf(error) === 'CONCURRENT_UPDATE') {
        outcomes.set(key, 'changedMeanwhile');
      } else {
        outcomes.set(key, 'failed');
        failures.push({ object, recordId, error: message });
      }
    }
  }
  return { outcomes, failures };
}

/**
 * One report of the two halves: the sealed objects as they were decided, with
 * what became of their records, and the others as the walk filled them.
 */
export function joinSealed(
  decided: OwningCompanyBackfillReport,
  rest: OwningCompanyBackfillReport,
  sealed: ReadonlySet<string>,
  failures: readonly OwningCompanyBackfillFailure[],
  became: (organizationId: string | null, object: string) => { written: number; changedMeanwhile: number; failed: number },
): OwningCompanyBackfillReport {
  const organizations = rest.organizations.map((organization) => {
    const { organizationId } = organization;
    const first = decided.organizations.find((one) => one.organizationId === organizationId)?.objects ?? [];
    // In the order they were filled; an object only the second walk found something in comes last.
    const names = new Set([...first, ...organization.objects].map(({ object }) => object));
    const objects = [...names].flatMap((name) => {
      const tally = (sealed.has(name) ? first : organization.objects).find(({ object }) => object === name);
      if (!tally) return [];
      return [sealed.has(name) ? { ...tally, ...became(organizationId, name) } : tally];
    });
    return { ...organization, objects };
  });
  const tallies = organizations.flatMap(({ objects }) => objects);
  const sum = (count: 'empty' | 'decided' | 'undecided' | 'written' | 'changedMeanwhile'): number =>
    tallies.reduce((total, tally) => total + tally[count], 0);
  return {
    ...rest,
    organizations,
    empty: sum('empty'),
    decided: sum('decided'),
    undecided: sum('undecided'),
    written: sum('written'),
    changedMeanwhile: sum('changedMeanwhile'),
    duplicates: [
      ...decided.duplicates.filter(({ object }) => sealed.has(object)),
      ...rest.duplicates.filter(({ object }) => !sealed.has(object)),
    ],
    failures: [...failures, ...rest.failures],
  };
}
