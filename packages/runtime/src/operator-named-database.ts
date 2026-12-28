// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The database an OPERATOR named, against the default datasource the project
 * declares (#46604).
 *
 * `resolveProjectDatabaseUrl` puts an explicit URL (`--database`,
 * `--database-url`, a host's `databaseUrl`) and the environment
 * (`OS_DATABASE_URL`) ahead of the datasource a `{ default: true }`
 * `datasourceMapping` rule names. That decided which database a boot OPENED as
 * its `default`, and what every command printed. It did not decide where
 * objects went: the rule was installed on the engine unchanged, so the tables,
 * the records and `os migrate apply --allow-destructive` all went to the
 * declared datasource.
 *
 * Two halves, one kernel service:
 *
 *  - {@link DefaultDatasourcePlugin} records, in its `init()`, that the URL it
 *    opens was named by an operator;
 *  - `AppPlugin` reads that before it installs the mapping, and routes what the
 *    DEFAULT rule covers to `default`, the opened database.
 *
 * Only a default rule yields. An object bound to a datasource by its own
 * `datasource`, or by a rule on its namespace, package or name pattern, was
 * placed there by name and stays.
 */

import { redactUrlCredentials } from '@objectstack/spec/data';
import { datasourceUrlOf } from './resolve-project-database.js';

/** The kernel service the record is kept on. Absent on a boot whose database no operator named. */
export const OPERATOR_NAMED_DATABASE_SERVICE = 'operator-named-database';

export interface OperatorNamedDatabase {
    /** The URL as the operator named it. ⛔ Never print it: it carries its password. */
    readonly url: string;
    /**
     * Did this boot open it as the engine's default driver? `false` until the
     * connect, and when another plugin's driver already held that place.
     */
    opened: boolean;
    /** Whether the boot already said which of the two databases it took. */
    announced: boolean;
}

interface ServiceContext {
    getService<T>(name: string): T;
    registerService(name: string, service: unknown): void;
}

/** Record it, from the producer's `init()`: Phase 1, before any mapping is installed. */
export function recordOperatorNamedDatabase(ctx: ServiceContext, url: string): OperatorNamedDatabase {
    const record: OperatorNamedDatabase = { url, opened: false, announced: false };
    ctx.registerService(OPERATOR_NAMED_DATABASE_SERVICE, record);
    return record;
}

/** The record, or `undefined` when no operator named this boot's database. */
export function readOperatorNamedDatabase(ctx: Pick<ServiceContext, 'getService'>): OperatorNamedDatabase | undefined {
    try {
        const record = ctx.getService<OperatorNamedDatabase | undefined>(OPERATOR_NAMED_DATABASE_SERVICE);
        return typeof record?.url === 'string' ? record : undefined;
    } catch {
        return undefined; // not registered
    }
}

/** The members of a `datasourceMapping` rule read here; the rest are carried through. */
export interface MappingRule {
    datasource: string;
    default?: boolean;
    namespace?: string;
    package?: string;
    objectPattern?: string;
    priority?: number;
}

/**
 * Is `ds` the very database the operator named? Then nothing is overridden,
 * and the declaration keeps its own connection settings (pool, TLS): a project
 * whose default datasource reads `process.env.OS_DATABASE_URL` is this case.
 * Compared without passwords, which a published declaration may not carry.
 * Two spellings of one database read as different, which is harmless: the
 * objects then go to that same database through the operator's URL.
 */
function isNamedDatabase(ds: unknown, named: OperatorNamedDatabase): boolean {
    if (!ds || typeof ds !== 'object') return false;
    const declared = datasourceUrlOf(ds as { driver?: unknown; config?: unknown });
    return declared !== undefined && redactUrlCredentials(declared) === redactUrlCredentials(named.url);
}

/**
 * The rules to install when an operator named the database: each default rule
 * that names a declared datasource names `default` instead. `yielded` lists
 * those datasources, once each. A rule that also matches by name keeps that
 * half, directly ahead of its default half and at the same priority, so the
 * objects it names stay where it puts them.
 */
export function yieldDefaultRules<R extends MappingRule>(
    rules: readonly R[],
    datasources: readonly unknown[],
    named: OperatorNamedDatabase,
): { rules: R[]; yielded: string[] } {
    const yielded = new Set<string>();
    const out = rules.flatMap((rule): R[] => {
        if (rule?.default !== true || typeof rule.datasource !== 'string' || rule.datasource === 'default') return [rule];
        const declared = datasources.find((d) => (d as { name?: unknown } | null)?.name === rule.datasource);
        if (isNamedDatabase(declared, named)) return [rule];
        yielded.add(rule.datasource);
        const { namespace, package: packageId, objectPattern, ...rest } = rule;
        const fallback = { ...rest, datasource: 'default' } as R;
        if (!namespace && !packageId && !objectPattern) return [fallback];
        return [{ ...rule, default: undefined }, fallback];
    });
    return { rules: out, yielded: [...yielded] };
}

/** What the boot says once: which database it took, and what to do when that is not the one meant. */
export function operatorNamedDatabaseNotice(yielded: readonly string[]): string {
    const names = yielded.map((name) => `'${name}'`).join(', ');
    return (
        `The database named on this run (--database, --database-url, OS_DATABASE_URL or databaseUrl) is used in place of `
        + `the project's declared default datasource ${names}: every object the default datasourceMapping rule covers is `
        + `read and written there. Records already in ${names} are not moved. To use ${names}, name no database.`
    );
}
