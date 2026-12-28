// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D3] Which switched-on pull jobs write the same records: the ones
 * whose mappings fill one object and match its rows by one `upsertKey`.
 *
 * Two mappings may fill one object (ADR-0153 decides that a second one is not
 * refused), and while both run they agree. What a person has to know is that
 * the rows belong to both: each run stamps the rows it writes as its own, so a
 * job that is switched off, or whose rows are purged, takes records from the
 * other with it. Two readers say so and both ask this module:
 *
 * - the metadata doors (`@objectstack/metadata-protocol`), when a job is
 *   switched on or off, its mapping changes, or its package is uninstalled;
 * - the purge (`@objectstack/service-automation`), for the other jobs whose
 *   records it can remove.
 *
 * Pure: it reads the definitions its caller serves and resolves a mapping by
 * the caller's own reader, which is the rule a pull resolves it by (ADR-0150
 * D3).
 */

type Rec = Record<string, unknown>;

/** The columns a pull stamps with its mapping's name and package before it matches a row, so a key may hold them. */
const SYNC_SOURCE = '_sync_source';
const SYNC_SOURCE_PACKAGE = '_sync_source_package';

/** The mapping a job's `pull.mapping` names, and the package that holds it (absent: the environment). */
export interface ResolvedPullMapping {
  readonly item: unknown;
  readonly packageId?: string;
  /**
   * The connector definition the mapping's `connector` name resolves to for
   * that holder. Only a caller that compares `source` answers it.
   */
  readonly connector?: unknown;
}

/** One switched-on pull job, and the records it writes. */
export interface PullJobTarget {
  /** The job's name. */
  readonly name: string;
  /** The package that declares the job; absent for one no package declares. */
  readonly packageId?: string;
  /** The job as served, for its label. */
  readonly job: Readonly<Rec>;
  /** The organization the job runs in, when it declares one. */
  readonly organization?: string;
  readonly mapping: string;
  /** The package that holds the mapping; absent for one the environment holds. */
  readonly mappingPackage?: string;
  readonly object: string;
  /** The fields the rows are matched by, sorted: the order does not change which row matches. */
  readonly upsertKey: readonly string[];
  /**
   * The source as one comparable text: two sources that are set up alike have
   * equal texts. A connector instance is compared by how it is set up where the
   * caller answers {@link ResolvedPullMapping.connector}, and by its name
   * otherwise. Two instances set up alike can still be signed in to two
   * accounts, and this does not tell those apart.
   */
  readonly source: string;
}

const isRecord = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The `_packageId` the registry stamps on an item loaded from a stored row that is bound to no package. */
const NO_PACKAGE_SENTINEL = 'sys_metadata';

/** The package that declares a served item; `undefined` for one the environment holds. */
export function declaringPackageOf(item: unknown): string | undefined {
  const stamped = isRecord(item) ? item._packageId : undefined;
  return typeof stamped === 'string' && stamped !== '' && stamped !== NO_PACKAGE_SENTINEL ? stamped : undefined;
}

/** `value` as JSON with every object's keys sorted, so two spellings of one value compare equal. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, member: unknown) => (isRecord(member)
    ? Object.fromEntries(Object.entries(member).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : member)) ?? '';
}

/**
 * What a mapping reads, without how it reads it: `watermark`, `paging` and the
 * delete policy are left out, so an incremental job and a full one over one
 * endpoint read the same source. No package and no connector name is part of it
 * where the connector is known: a duplicated package copies the connector too,
 * under a name of its own, and reads the original's source. An omitted
 * `recordsPath` is `body`, as a pull reads it.
 */
function sourceOf(mapping: Rec, instance: unknown): string | undefined {
  const { connectorSource, datasourceSource } = mapping;
  if (isRecord(connectorSource)) {
    const { connector, action, input, recordsPath } = connectorSource;
    const through = isRecord(instance) && typeof instance.provider === 'string'
      ? { provider: instance.provider, providerConfig: instance.providerConfig ?? {}, auth: instance.auth }
      : { connector };
    return canonical({ ...through, action, input: input ?? {}, recordsPath: typeof recordsPath === 'string' ? recordsPath : 'body' });
  }
  return isRecord(datasourceSource) ? canonical({ object: datasourceSource.object }) : undefined;
}

/** The object a mapping fills and the key it matches rows by; `undefined` for a mapping that matches none. */
function matchedTargetOf(mapping: unknown): { object: string; upsertKey: readonly string[] } | undefined {
  if (!isRecord(mapping) || typeof mapping.targetObject !== 'string' || mapping.targetObject === '') return undefined;
  if (!Array.isArray(mapping.upsertKey)) return undefined;
  const key = (mapping.upsertKey as unknown[]).filter((field): field is string => typeof field === 'string' && field !== '');
  return key.length === 0 ? undefined : { object: mapping.targetObject, upsertKey: [...new Set(key)].sort() };
}

/**
 * Every switched-on pull job among `jobs`, with what it writes. A job whose
 * mapping `resolveMapping` does not answer, or whose mapping names no source
 * or no `upsertKey`, writes no record another job matches and is left out.
 *
 * @param jobs the served `job` items, each with its `_packageId`.
 */
export function pullJobTargets(
  jobs: readonly unknown[],
  resolveMapping: (name: string, packageId: string | undefined) => ResolvedPullMapping | undefined,
): PullJobTarget[] {
  const targets: PullJobTarget[] = [];
  for (const job of jobs) {
    if (!isRecord(job) || typeof job.name !== 'string' || job.enabled === false || !isRecord(job.pull)) continue;
    const { mapping } = job.pull;
    if (typeof mapping !== 'string') continue;
    const packageId = declaringPackageOf(job);
    const resolved = resolveMapping(mapping, packageId);
    const matched = matchedTargetOf(resolved?.item);
    const source = isRecord(resolved?.item) ? sourceOf(resolved.item, resolved.connector) : undefined;
    if (!resolved || !matched || source === undefined) continue;
    targets.push({
      name: job.name,
      ...(packageId !== undefined ? { packageId } : {}),
      job,
      ...(typeof job.organization === 'string' && job.organization !== '' ? { organization: job.organization } : {}),
      mapping,
      ...(resolved.packageId !== undefined ? { mappingPackage: resolved.packageId } : {}),
      ...matched,
      source,
    });
  }
  return targets;
}

/**
 * Whether two jobs write the same records through two mappings. Two jobs on
 * ONE mapping do not count: they keep one read position and stamp the rows
 * alike, so neither takes a record from the other. Two jobs that each declare
 * an organization, and not the same one, write different rows, and so do two
 * whose key holds the column that tells their mappings apart.
 */
export function writesSameRecords(a: PullJobTarget, b: PullJobTarget): boolean {
  if (a.mapping === b.mapping && a.mappingPackage === b.mappingPackage) return false;
  if (a.organization !== undefined && b.organization !== undefined && a.organization !== b.organization) return false;
  if (a.upsertKey.includes(SYNC_SOURCE) && a.mapping !== b.mapping) return false;
  if (a.upsertKey.includes(SYNC_SOURCE_PACKAGE) && a.mappingPackage !== b.mappingPackage) return false;
  return a.object === b.object && a.upsertKey.length === b.upsertKey.length && a.upsertKey.every((field, i) => field === b.upsertKey[i]);
}
