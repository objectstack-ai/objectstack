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
 * placed there by name and stays. When that leaves the named database NONE of
 * the objects (`objectPattern: '*'`), the boot is refused before it makes a table:
 * it would report one database and change another.
 */

import { resolve as resolvePath } from 'node:path';
import { isFederatedObject } from '@objectstack/core';
import { redactUrlCredentials } from '@objectstack/spec/data';
import { datasourceUrlOf } from './resolve-project-database.js';

/** The kernel service the record is kept on. Absent on a boot whose database no operator named. */
export const OPERATOR_NAMED_DATABASE_SERVICE = 'operator-named-database';

export interface OperatorNamedDatabase {
    /** The URL as the operator named it. ⛔ Never print it: it carries its password. */
    readonly url: string;
    /** Whether the boot already said which of the two databases it took. */
    announced: boolean;
}

interface ServiceContext {
    getService<T>(name: string): T;
    registerService(name: string, service: unknown): void;
}

/** Record it, from the producer's `init()`: Phase 1, before any mapping is installed. */
export function recordOperatorNamedDatabase(ctx: ServiceContext, url: string): OperatorNamedDatabase {
    const record: OperatorNamedDatabase = { url, announced: false };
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

const DEFAULT_PORTS: Record<string, string> = { postgres: '5432', mysql: '3306' };
/** The URL parameters that select other tables on the same server and database. */
const NAMESPACE_PARAMS = ['schema', 'currentSchema', 'search_path', 'options'];

/**
 * WHICH database a URL names, whatever user, password, TLS or pool settings it
 * brings. `undefined` for one that has no identity to compare: a private
 * in-memory database, a retired engine, or a URL that does not parse.
 */
function databaseIdentity(url: string | undefined): string | undefined {
    if (!url || url.includes(':memory:') || url.startsWith('memory:') || url.startsWith('mongodb:')) return undefined;
    const file = /^(?:file|sqlite3?|wasm-sqlite):(?:\/\/(?=\/))?([^?]+)/i.exec(url);
    if (file) return `file:${resolvePath(file[1])}`;
    try {
        const u = new URL(url);
        const scheme = u.protocol.slice(0, -1).replace(/^postgresql$/, 'postgres');
        const namespace = NAMESPACE_PARAMS.map((key) => u.searchParams.get(key) ?? '').join('|');
        return `${scheme}://${u.hostname.toLowerCase()}:${u.port || (DEFAULT_PORTS[scheme] ?? '')}${u.pathname.replace(/\/$/, '')}#${namespace}`;
    } catch {
        return undefined;
    }
}

/**
 * Is `ds` the very database the operator named? Then nothing is overridden,
 * and the declaration keeps its own connection settings (pool, TLS): a project
 * whose default datasource reads `process.env.OS_DATABASE_URL` is this case.
 */
function isNamedDatabase(ds: unknown, named: OperatorNamedDatabase): boolean {
    if (!ds || typeof ds !== 'object') return false;
    const declared = datasourceUrlOf(ds as { driver?: unknown; config?: unknown });
    const identity = databaseIdentity(declared);
    return identity !== undefined && identity === databaseIdentity(named.url);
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

/** Every way an operator names a database (`resolveProjectDatabaseUrl`'s `explicit` and `env` rungs). */
const NAMING_SOURCES =
    '--database, --database-url, --fresh, databaseUrl, OS_DATABASE_URL, DATABASE_URL or TURSO_DATABASE_URL';

/** What the boot says once: which database it took, and what to do when that is not the one meant. */
export function operatorNamedDatabaseNotice(yielded: readonly string[]): string {
    const names = yielded.map((name) => `'${name}'`).join(', ');
    return (
        `The database named on this run (by ${NAMING_SOURCES}) is used in place of `
        + `the project's declared default datasource ${names}: every object the default datasourceMapping rule covers is `
        + `read and written there. Records already in ${names} are not moved. To use ${names}, name its own address, or name no database in any of these ways.`
    );
}

/** The two engine reads the refusal is judged on. */
interface RoutingEngine {
    readonly registry: { getAllObjects(): unknown[] };
    resolveEffectiveDatasource?(objectName: string): string | undefined;
}

/**
 * Why this boot must stop, or `null`: the installed rules leave the named
 * database none of the registered objects, and place them in declared
 * datasources that are other databases. The ENGINE says where each object
 * goes. An object in a datasource this stack does not declare decides nothing.
 */
export function namedDatabaseRefusal(
    engine: RoutingEngine,
    datasources: readonly unknown[],
    named: OperatorNamedDatabase,
): string | null {
    if (typeof engine.resolveEffectiveDatasource !== 'function') return null;
    const elsewhere = new Set<string>();
    for (const object of engine.registry.getAllObjects() as Array<{ name?: unknown }>) {
        if (typeof object?.name !== 'string' || isFederatedObject(object)) continue;
        const datasource = engine.resolveEffectiveDatasource(object.name);
        if (datasource === undefined || datasource === 'default') return null;
        const declared = datasources.find((d) => (d as { name?: unknown } | null)?.name === datasource);
        if (isNamedDatabase(declared, named)) return null;
        if (declared) elsewhere.add(datasource);
    }
    if (elsewhere.size === 0) return null;
    const names = [...elsewhere].map((name) => `'${name}'`).join(', ');
    return (
        `The database named on this run (${redactUrlCredentials(named.url)}) would hold none of this project's objects: `
        + `its datasourceMapping rules place every one of them, by name, in ${names}. The run would report the first and `
        + `change the second, so it stopped, with no table made. To work on ${names}, name its own address, or name `
        + `no database (by ${NAMING_SOURCES}); or change the rules. If both are one database, spell its `
        + 'address the same way in both places.'
    );
}
