// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 M1, D4.7] The boot's reconcile of the sharing rules of every
 * object served NARROWER than its app declares it.
 *
 * A rule's grants are not written while an object is public (`inertGrantReason`
 * in `sharing-service.ts`), and a declared rule's backfill runs once per
 * version of the declaration, which does not hash the object's default
 * visibility (`declaredRuleVersion`). So an object the customer's difference
 * makes narrower than the app's (`private` over `public_read_write`, say)
 * holds the declared rules' grants only where something reconciled them:
 *
 *  - the Setup door reconciles the object after its save
 *    (`@objectstack/runtime`, `object-default-visibility.ts`);
 *  - a difference that reached the object another way — a pair installed or
 *    imported with the key, a stored value another version wrote that the
 *    fold serves `private` (ADR-0168 D4.7) — has no such save. This pass
 *    covers it: at `kernel:bootstrapped`, after the declared-rule backfill's
 *    revoke half, every object whose served default visibility is narrower
 *    than its owner's declaration has all its rules reconciled
 *    (`evaluateAllRulesForObject`), so the people a rule shares with read
 *    what it shares with them, instead of nothing.
 *
 * Narrower is judged on the sharing service's own reading
 * ({@link effectiveSharingModel}): `public` > `read` > `private`. An object
 * served as declared, or wider, is not touched (its rule grants are inert or
 * already reconciled by the boot's authored-rule backfill). Best-effort per
 * object: one failure is named and the others still run.
 */

import { effectiveSharingModel } from './sharing-service.js';

/** The registry members the pass reads. */
export interface AdjustedVisibilityRegistry {
  getAllObjects?(): unknown[];
  getObjectOwner?(name: string): { packageId?: string; definition?: unknown } | undefined;
}

/** The rule service member the pass calls. */
export interface AdjustedVisibilityRules {
  evaluateAllRulesForObject(object: string): Promise<number>;
}

const WIDTH: Readonly<Record<'private' | 'read' | 'public', number>> = Object.freeze({ private: 0, read: 1, public: 2 });

/**
 * The objects served narrower than their owner declares them, by name. An
 * object no package owns (its declaration is the served body) is never one.
 */
export function objectsServedNarrowerThanDeclared(registry: AdjustedVisibilityRegistry | undefined): string[] {
  const out: string[] = [];
  for (const served of registry?.getAllObjects?.() ?? []) {
    const name = (served as { name?: unknown } | null)?.name;
    if (typeof name !== 'string' || name === '') continue;
    const owner = registry?.getObjectOwner?.(name);
    if (!owner || typeof owner.definition !== 'object' || owner.definition === null) continue;
    if (WIDTH[effectiveSharingModel(served)] < WIDTH[effectiveSharingModel(owner.definition)]) out.push(name);
  }
  return out;
}

/**
 * Reconcile every rule of each object {@link objectsServedNarrowerThanDeclared}
 * names. Answers the objects reconciled.
 */
export async function reconcileAdjustedDefaultVisibilityAtBoot(
  registry: AdjustedVisibilityRegistry | undefined,
  rules: AdjustedVisibilityRules,
  logger?: { warn?(message: string, meta?: unknown): void },
): Promise<string[]> {
  const reconciled: string[] = [];
  for (const object of objectsServedNarrowerThanDeclared(registry)) {
    try {
      await rules.evaluateAllRulesForObject(object);
      reconciled.push(object);
    } catch (err: any) {
      logger?.warn?.(
        `SharingServicePlugin: the sharing rules of object '${object}', served narrower than its app declares it, were ` +
          'not reconciled at boot, so a rule may share none of its existing records until one is saved',
        { object, error: err?.message },
      );
    }
  }
  return reconciled;
}
