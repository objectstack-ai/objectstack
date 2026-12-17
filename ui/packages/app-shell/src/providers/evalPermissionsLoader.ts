/**
 * The lazy door to `@objectstack/formula/eval-permissions` (objectstack#40029).
 *
 * `toEvalPermissions` parses the `/auth/me/permissions` answer with
 * `EffectiveObjectPermissionSchema`, and that schema's module carries zod's
 * schema graph. A static import of it from the predicate scope would put both
 * on every console page load, so the adapter is loaded with `import()` instead:
 * {@link ExpressionProvider} starts the load when it mounts, beside the
 * permissions fetch it is waiting on, and binds `current_user.can(...)` once
 * BOTH have landed. The answer is still parsed by the formula package's one
 * door, with the published schema; nothing here restates either.
 *
 * Until the adapter has loaded, the binding is UNBOUND, which is the state the
 * provider already holds while the permissions answer itself is in flight:
 * `can` refuses with a fault and each surface applies its own fault policy.
 * A load that fails leaves it unbound for good and says so once.
 */

import type { EvalPermissions } from '@objectstack/formula';

/** `toEvalPermissions` from `@objectstack/formula/eval-permissions`. */
export type ToEvalPermissions = (objects: unknown) => EvalPermissions;

let adapter: ToEvalPermissions | null = null;
let pending: Promise<ToEvalPermissions | null> | null = null;
const listeners = new Set<() => void>();

/**
 * Start (or join) the adapter's load. Resolves to the adapter, or `null` when
 * the module could not be loaded, which is reported once on the console.
 */
export function loadEvalPermissionsAdapter(): Promise<ToEvalPermissions | null> {
  if (!pending) {
    pending = import('@objectstack/formula/eval-permissions').then(
      (m) => {
        adapter = m.toEvalPermissions;
        for (const listener of listeners) listener();
        return adapter;
      },
      (err: unknown) => {
        console.error(
          '[object-ui] current_user.can(object, verb) is not bound: the permissions adapter '
            + `(@objectstack/formula/eval-permissions) failed to load — ${err instanceof Error ? err.message : String(err)}`,
        );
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

/** `useSyncExternalStore` subscription: called once when the adapter lands. */
export function subscribeEvalPermissionsAdapter(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
