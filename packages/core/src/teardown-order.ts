// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The order in which a kernel calls `destroy()`: the reverse of the order it is
 * given, except that the plugins whose `destroy()` closes a database come last.
 *
 * A `destroy()` may still write: the audit plugin's buffered record views, a
 * sealing pass in flight, the job service settling the runs it interrupted. A
 * plugin that writes depends on the data engine, not on the plugin that opened
 * the database, so neither the dependency graph nor the registration order says
 * which of the two stops first. With the database closed first, the write is
 * lost, or it waits on the closed pool until the kernel's shutdown limit.
 *
 * The rule lives here, once, for the three teardowns there are:
 * `ObjectKernel`'s shutdown, its failed-boot rollback, and `LiteKernel`'s
 * shutdown. ⛔ It is not a dependency for the writing plugin to declare: the
 * next writer would forget it.
 *
 * Internal to the two kernels, so the package index does not export it.
 */

/** The plugins whose `destroy()` disconnects datasources. */
const DATABASE_CLOSING_PLUGINS: ReadonlySet<string> = new Set([
    // Every declared or admin-created datasource (`disconnectAll`).
    'com.objectstack.service-datasource-admin',
    // The `default` datasource.
    'com.objectstack.runtime.default-datasource',
]);

export function resolveTeardownOrder<P extends { name: string }>(plugins: Iterable<P>): P[] {
    const reversed = [...plugins].reverse();
    return [
        ...reversed.filter((plugin) => !DATABASE_CLOSING_PLUGINS.has(plugin.name)),
        ...reversed.filter((plugin) => DATABASE_CLOSING_PLUGINS.has(plugin.name)),
    ];
}
