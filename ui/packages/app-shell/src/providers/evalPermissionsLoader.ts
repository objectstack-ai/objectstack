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
 * ## A failed load is retried, and shown
 *
 * A failed load is reported on the console and thrown by the owed reads of the
 * render that follows, to the nearest error boundary: the failure is visible
 * where the content would have been. It is then forgotten, so the next read
 * (the boundary's retry, a remount, a navigation) loads again.
 */

import type { EvalPermissions } from '@objectstack/formula';

/** `toEvalPermissions` from `@objectstack/formula/eval-permissions`. */
export type ToEvalPermissions = (objects: unknown) => EvalPermissions;

let adapter: ToEvalPermissions | null = null;
let pending: Promise<ToEvalPermissions | null> | null = null;
/** The last load's failure, until the task that first threw it has ended. */
let failure: unknown = undefined;
let failed = false;
let forgetScheduled = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * Start (or join) the adapter's load. Resolves to the adapter, or `null` when
 * the module could not be loaded (reported on the console). A failed load is
 * not kept: the next call after the failure has been handed on loads again.
 */
export function loadEvalPermissionsAdapter(): Promise<ToEvalPermissions | null> {
  if (adapter) return Promise.resolve(adapter);
  if (!pending) {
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
            + 'The next render that needs it shows the error and loads it again.',
        );
        failure = err;
        failed = true;
        pending = null;
        notify();
        return null;
      },
    );
  }
  return pending;
}

/** The adapter if its load has landed, else `null`. Reads only; starts nothing. */
export function loadedEvalPermissionsAdapter(): ToEvalPermissions | null {
  return adapter;
}

/**
 * Read the adapter where a binding is owed, inside a render: the adapter if it
 * has landed; otherwise this THROWS — the last load's failure, to the nearest
 * error boundary (for the render that follows the failure only), or else the load (started or joined here) to the
 * nearest `<Suspense>`. ⛔ Call it only during render, and only when the
 * permissions answer has loaded: without one there is nothing to bind and
 * nothing to wait for.
 */
export function readEvalPermissionsAdapter(): ToEvalPermissions {
  if (adapter) return adapter;
  if (failed) {
    const err = failure instanceof Error ? failure : new Error(String(failure));
    // Forgotten after this task, not on this read: React re-renders a tree
    // that threw once, synchronously, before it commits the error, and that
    // retry must see the same failure or it would start a new load and the
    // boundary would never show. The next read after that loads again.
    if (!forgetScheduled) {
      forgetScheduled = true;
      setTimeout(() => {
        failed = false;
        failure = undefined;
        forgetScheduled = false;
      }, 0);
    }
    throw err;
  }
  throw loadEvalPermissionsAdapter();
}

/** `useSyncExternalStore` subscription: called when a load lands or fails. */
export function subscribeEvalPermissionsAdapter(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
