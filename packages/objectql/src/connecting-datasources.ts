// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which datasources are still connecting, as the routing asks it.
 *
 * A start does not wait for an outside datasource (`DatasourceConnectionService`
 * in `@objectstack/service-datasource`), and an edit of a connected one in Setup
 * takes its driver out before the new one opens. A package's `defaultDatasource`
 * is a route while its driver is registered, and the default database serves the
 * package when nothing answers for the name. Without this question a package that registers while
 * that connect is under way has its rows written into the default database,
 * where nobody reads them once the datasource has connected.
 *
 * The connection service holds the answer; `ObjectQLPlugin` hands the engine a
 * reader of it ({@link DATASOURCE_CONNECTING_SLOT}). `index.ts` re-exports nothing from this module.
 */

/**
 * The engine member that holds the reader, set by `ObjectQLPlugin.init()`. An
 * engine without one has no datasource that is still connecting.
 */
export const DATASOURCE_CONNECTING_SLOT = Symbol.for('objectstack.objectql.datasourceConnecting');

/** Is the connect of `datasource` still under way, with no driver and no verdict yet? */
export function isDatasourceConnecting(engine: object, datasource: string): boolean {
  const read = (engine as Record<symbol, unknown>)[DATASOURCE_CONNECTING_SLOT];
  return typeof read === 'function' && read(datasource) === true;
}

/** The answer of the kernel's `datasource-connection` service, read where it is used; `false` without one. */
export function connectingInKernel(ctx: { getService<T>(name: string): T }, datasource: string): boolean {
  try {
    const connection = ctx.getService<{ pendingConnect?(name: string): unknown }>('datasource-connection');
    return connection?.pendingConnect?.(datasource) !== undefined;
  } catch {
    return false;
  }
}
