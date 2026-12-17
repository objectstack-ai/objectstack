/**
 * The lazy door to `@objectstack/formula/eval-permissions` (objectstack#40029).
 *
 * `toEvalPermissions` parses the `/auth/me/permissions` answer with
 * `EffectiveObjectPermissionSchema`, and that schema's module carries zod's
 * schema graph. A static import of it from the predicate scope would put both
 * on every console page load, so the adapter is loaded with `import()` instead.
 * The console starts the load at boot (`main.tsx`), beside its first reads, and
 * the predicate scope starts or joins it on first use. The answer is still
 * parsed by the formula package's one door, with the published schema; nothing
 * here restates either.
 *
 * ## A hold, never a verdict from an unbound scope
 *
 * Once the permissions answer has loaded, a binding is OWED, and a render that
 * reads it while the adapter is still loading SUSPENDS (it throws the load to
 * the nearest `<Suspense>`) rather than evaluating `current_user.can(...)` /
 * `hasCapability(...)` against a scope that cannot answer them
 * ({@link readEvalPermissionsAdapter}). So no surface below a loaded
 * `MePermissionsProvider` sees an unbound scope because of this load: the same
 * guarantee the provider's own loading fallback gives while the answer itself
 * is in flight.
 *
 * The console does not lean on that suspend: it mounts
 * `EvalPermissionsAdapterGate` directly under its `MePermissionsProvider`,
 * which keeps the provider's loading fallback up until the adapter has landed
 * as well. The suspend is what holds every mount that has no such gate.
 *
 * ## A failed load is shown, and retried
 *
 * A failed load is reported on the console and KEPT as the failure, not as an
 * answer: {@link evalPermissionsAdapterFailure} publishes it, and an owed read
 * throws it to the nearest error boundary. Nothing times it out (a timer raced
 * React's own re-render of a tree that threw). It is dropped by the next
 * {@link loadEvalPermissionsAdapter} call, which loads again: the Retry of
 * `EvalPermissionsAdapterGate`, that gate's mount, or the mount of any
 * predicate scope. The console holds its shell behind that gate, so there the
 * failure is the splash with its Retry, where the permissions fetch shows its
 * own.
 */

import type { EvalPermissions } from '@objectstack/formula';

/** `toEvalPermissions` from `@objectstack/formula/eval-permissions`. */
export type ToEvalPermissions = (objects: unknown) => EvalPermissions;

let adapter: ToEvalPermissions | null = null;
let pending: Promise<ToEvalPermissions | null> | null = null;
/** The last load's failure, until the next load starts. */
let failure: Error | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * Start (or join) the adapter's load. Resolves to the adapter, or `null` when
 * the module could not be loaded (reported on the console). A failed load is
 * not kept as an answer: a call made after one drops the failure and loads
 * again. ⛔ Not during render once a load has failed (it notifies subscribers);
 * a render reads through {@link readEvalPermissionsAdapter}.
 */
export function loadEvalPermissionsAdapter(): Promise<ToEvalPermissions | null> {
  if (adapter) return Promise.resolve(adapter);
  if (!pending) {
    const retried = failure !== null;
    failure = null;
    pending = import('@objectstack/formula/eval-permissions').then(
      (m) => {
        adapter = m.toEvalPermissions;
        pending = null;
        notify();
        return adapter;
      },
      (err: unknown) => {
        console.error(
          '[object-ui] current_user.can(object, verb) and hasCapability(name) cannot be bound: the permissions '
            + `adapter (@objectstack/formula/eval-permissions) failed to load — ${err instanceof Error ? err.message : String(err)}. `
            + 'The surface that needs it shows the error; its retry loads it again.',
        );
        failure = err instanceof Error ? err : new Error(String(err));
        pending = null;
        notify();
        return null;
      },
    );
    if (retried) notify();
  }
  return pending;
}

/** The adapter if its load has landed, else `null`. Reads only; starts nothing. */
export function loadedEvalPermissionsAdapter(): ToEvalPermissions | null {
  return adapter;
}

/** The last load's failure, or `null` (none, or a load is running again). Reads only. */
export function evalPermissionsAdapterFailure(): Error | null {
  return failure;
}

/**
 * Read the adapter where a binding is owed, inside a render: the adapter if it
 * has landed; otherwise this THROWS — the last load's failure, to the nearest
 * error boundary, or else the load (started or joined here) to the nearest
 * `<Suspense>`. The failure is thrown for as long as it stands: it is dropped
 * by the next {@link loadEvalPermissionsAdapter} call, never by this read.
 * ⛔ Call it only during render, and only when the permissions answer has
 * loaded: without one there is nothing to bind and nothing to wait for.
 */
export function readEvalPermissionsAdapter(): ToEvalPermissions {
  if (adapter) return adapter;
  if (failure) throw failure;
  throw loadEvalPermissionsAdapter();
}

/** `useSyncExternalStore` subscription: called when a load starts again, lands or fails. */
export function subscribeEvalPermissionsAdapter(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
