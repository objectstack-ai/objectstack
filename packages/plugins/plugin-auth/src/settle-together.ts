// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46223] Run passes that withdraw access side by side, and answer only once every
 * one of them has ended.
 *
 * `Promise.all` answers at the first failure while the others still run. For a boot
 * pass that is a revocation nobody waits for: the server would listen before it
 * finished, and its own failure would be reported nowhere. Here a failure is thrown
 * after the last pass ends, and several failures are thrown together.
 */
export async function settleTogether<T extends readonly unknown[]>(
  passes: readonly [...{ [K in keyof T]: Promise<T[K]> }],
): Promise<T> {
  const settled = await Promise.allSettled(passes);
  const failures: unknown[] = settled.flatMap((pass) => (pass.status === 'rejected' ? [pass.reason as unknown] : []));
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    const said = failures.map((e) => (e instanceof Error ? e.message : String(e))).join('; ');
    throw Object.assign(new Error(said), { errors: failures });
  }
  return settled.map((pass) => (pass as PromiseFulfilledResult<unknown>).value) as unknown as T;
}
