// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { resolveArtifactPackageOrder } from '@objectstack/core';

/**
 * [ADR-0090 D5, #7555] The PLATFORM's own human baseline permission set.
 *
 * Every authenticated human principal resolves this set in addition to whatever
 * else they hold. It is the platform floor: read on the better-auth identity
 * tables and self-service on the caller's own preference rows — the grants that
 * keep `/auth/me`, the org switcher and the built-in Account app working for a
 * member who holds no application profile at all. A platform app's platform
 * object belongs here (maintainer ruling, 2026-08-11).
 */
export const PLATFORM_BASELINE_PERMISSION_SET = 'member_default';

/**
 * [#7555] The human baseline as the LIST of set names it actually is: the
 * app/deployment-declared baseline COMPOSED WITH the platform baseline — never
 * one displacing the other.
 *
 * ADR-0090 D5 rules the baseline additive without exception ("The fallback
 * cliff is abolished. … `everyone` is additive like any other position:
 * baseline ∪ explicit, always"), and narrows `isDefault` to "a package-authored
 * *suggestion* consumed once at install time … never a runtime fallback". The
 * interim wiring below (`appSecurityPluginOptions`) nevertheless funnels an
 * app's `isDefault` set into a SINGLE `fallbackPermissionSet` name, so
 * declaring one silently REPLACED `member_default` for every member of that
 * app. That is the D5 cliff in its other spelling — an app-authoring decision
 * costing members the entire platform floor — and #7555 measured what it does:
 * on the showcase, all 10 built-in Account nav entries are served and 7/7 of
 * the objects behind them answer 403, because the declared set names no `sys_*`
 * object and `member_default` was no longer in force.
 *
 * The composition is safe by construction in one direction only, which is the
 * direction that matters: the evaluator merges sets most-permissively, so
 * adding the platform baseline back can only ADD grants for human principals.
 * It is deliberately NOT a way to widen anything else —
 *
 *   • `null` still means "no baseline at all" and composes to `[]`. That is the
 *     one escape hatch, and it is all-or-nothing on purpose: a deployment that
 *     wants a floor NARROWER than the platform's states it by unbinding
 *     `member_default` from the `everyone` anchor (the D5 end state), not by
 *     naming a different set here.
 *   • AGENT principals never reach this list at all — ADR-0090 D10 gives them a
 *     restricted CEILING, not a human floor, and `resolvePermissionSetsForContext`
 *     branches before it is consulted.
 *
 * Order is app-set-first, platform-second, and load-bearing only for the
 * explain surface's reading order; the merge itself is order-independent.
 */
export function composeHumanBaselinePermissionSets(
  configured: string | null | undefined,
): string[] {
  if (!configured) return [];
  return configured === PLATFORM_BASELINE_PERMISSION_SET
    ? [PLATFORM_BASELINE_PERMISSION_SET]
    : [configured, PLATFORM_BASELINE_PERMISSION_SET];
}

/**
 * ADR-0090 D5 (interim wiring, supersedes ADR-0056 D7) — resolve the
 * app-declared default permission-set NAME from a stack's `permissions[]`.
 *
 * A permission set marked `isDefault` declares the app's suggested default
 * access posture. Until the built-in `everyone` position lands (ADR-0090 P2),
 * the CLI keeps using this name as the app's runtime baseline — composed with
 * the platform baseline, never replacing it (see
 * {@link composeHumanBaselinePermissionSets}, #7555); P2 replaces the mechanism
 * with an install-time suggestion bound to `everyone`.
 *
 * Returns the first `isDefault` set's `name`, or `undefined` when none is
 * declared (callers then run on the platform baseline alone).
 */
export function appDefaultPermissionSetName(permissions: unknown): string | undefined {
  if (!Array.isArray(permissions)) return undefined;
  for (const p of permissions) {
    if (p && typeof p === 'object') {
      const ps = p as { name?: unknown; isDefault?: unknown };
      if (ps.isDefault === true && typeof ps.name === 'string' && ps.name.length > 0) {
        return ps.name;
      }
    }
  }
  return undefined;
}

/**
 * [ADR-0130 D4, #15007] The app-declared default permission-set NAME, resolved
 * from wherever the artifact carries the declaration — the flattened top
 * level, or `packages[]`.
 *
 * ## What this exists to stop
 *
 * A multi-package artifact carries each definition twice today: flattened onto
 * the top level, and again inside `packages[i]`. Option B (the ADR-0130 D4
 * ruling on #14512) removes the flattened copy, so `packages[]` carries it
 * once. A reader that only ever looked at the top level does not fail when that
 * happens — it reads `undefined`, finds no `isDefault` set, and answers "the app
 * declared no default profile".
 *
 * For THIS reader that silence has a security posture attached. The name it
 * resolves becomes the `SecurityPlugin`'s `fallbackPermissionSet`, i.e. the
 * app's half of every authenticated human's additive baseline
 * ({@link composeHumanBaselinePermissionSets}). Losing it does not deny the
 * boot and does not log: the deployment simply runs on the platform floor
 * alone, and every member of a multi-package app quietly holds less than the
 * app declared they should. #7555 measured what that looks like from the
 * outside — nav entries served, 403 behind them — and could only measure it
 * because someone went looking.
 *
 * ## Top level FIRST, `packages[]` second — and why that order is the contract
 *
 * The reader half of the program lands while the artifact is still ADDITIVE, so
 * this function has to be a superset of the old read rather than a replacement
 * for it: for every artifact the platform emits today the flattened level
 * answers first and this returns exactly what it returned before. The
 * `packages[]` pass is consulted ONLY where the top level named no default —
 * which is precisely the option-B artifact. That is what makes this card
 * revertible on its own and safe to land before the emitter half (#14512).
 *
 * ## The condition is the ANSWER, never the container
 *
 * "The top level had none" is spelled as `appDefaultPermissionSetName` coming
 * back `undefined`, and deliberately NOT as the `permissions` array being
 * absent or empty. Branching on the container re-creates the silent loss this
 * card exists to remove, one shape further along: a config whose flattened
 * level carries permission sets but marks none of them `isDefault` — legal
 * today, and expressible by hand in any `objectstack.config.ts` — would
 * short-circuit the whole `packages[]` pass and resolve `undefined`, with
 * nothing thrown and nothing logged. Reading the container also hands back the
 * `[]`-is-truthy trap for free. The answer is the only condition that cannot
 * be wrong in either direction, so the answer is what this branches on.
 *
 * ⚠️ That is deliberately NOT the shape of the sibling reader's condition, and
 * the difference is a property of the readers, not an inconsistency to
 * converge away. `resolveStackCollection` (`packages/cli/src/utils/
 * stack-collections.ts`, #15006) branches on the CONTAINER — `if
 * (Array.isArray(top)) return top;` — and is right to: it returns a whole
 * collection, so a top level that carries the key has, by construction,
 * already answered, and `composeStacks` flattened that array into the union.
 * This reader extracts a DISTINGUISHED ELEMENT out of the collection instead,
 * so "the key is present" and "the key answers" are two different facts here
 * and one of them is the wrong one to branch on. Same discipline — start from
 * the expression this program replaced, consult `packages[]` only where it came
 * back empty — read against what each reader's expression actually returns.
 *
 * ## The order is `resolveArtifactPackageOrder`'s, not the array's
 *
 * The first package body that names a default wins, so with more than one
 * package declaring one, "first" has to mean the same thing here as it does
 * everywhere else the artifact is read. `resolveArtifactPackageOrder`
 * (`@objectstack/core`, ADR-0130 D4+D5, #14643) is the ONE place that turns an
 * artifact into its ordered package list — dependency-topological, so a package
 * that extends another is read after it regardless of which array slot it
 * occupies. ⛔ Do not iterate `config.packages` directly here; a second
 * traversal is a second ordering, and the depended-upon package would win or
 * lose by authoring accident.
 *
 * ## The package order is resolved BEFORE the top level is consulted
 *
 * Reading that line as a misplaced statement is the expected mistake, so: it is
 * placed there on purpose, and moving it below the early return is a behaviour
 * change. `resolveArtifactPackageOrder` REFUSES a malformed `packages` (not an
 * array, an unwrapped entry, a duplicate package id) with an ADR-0112 envelope,
 * and this reader does not catch it — swallowing it would resolve a permission
 * surface out of an artifact the loader refuses to load. Resolving the order
 * first is what keeps that refusal unconditional: an artifact is either
 * loadable or refused, and which answer this reader gives about it must not
 * depend on whether its flattened level happened to name a default first.
 *
 * ⛔ This reader has no `packages` guard of its own. Which `packages` values
 * are absent and which are refused is answered by `resolveArtifactPackageOrder`
 * alone. The rule is stated once, beside `AssembledPackageBodySchema`
 * (`@objectstack/spec`, `stack.zod.ts`). A private `undefined` check here
 * would be a second spelling of that answer. So `packages: null` is refused
 * here exactly when the resolver refuses it, with its envelope.
 *
 * ## One thing it deliberately does NOT do
 *
 * It does not look inside the SINGULAR `manifest`. That constraint is #7001's
 * and it still holds — the harness must not honour a declaration `serve.ts`
 * ignores. Note this is not a special case bolted on. When the artifact carries
 * no `packages` key, D4's second branch hands back the artifact ITSELF as the
 * one package body. So the package pass re-reads `permissions` from exactly
 * where the flattened read did, the top level, and nowhere else. That re-read
 * cannot change the answer, because the flattened read already returned
 * `undefined` for the same value.
 */
function declaredDefaultPermissionSetName(config: unknown): string | undefined {
  // [#39282] A loaded artifact: read at rest (`ArtifactPackageReadOptions`).
  const bodies = resolveArtifactPackageOrder(config, { posture: 'at-rest' });

  const flattened = (config as { permissions?: unknown } | null | undefined)?.permissions;
  const fromFlattened = appDefaultPermissionSetName(flattened);
  if (fromFlattened !== undefined) return fromFlattened;

  for (const body of bodies) {
    const declared = (body as { permissions?: unknown } | null | undefined)?.permissions;
    const fromPackage = appDefaultPermissionSetName(declared);
    if (fromPackage !== undefined) return fromPackage;
  }
  return undefined;
}

/**
 * [#7001] The `SecurityPlugin` options a stack config implies — ONE resolution
 * for EVERY boot path.
 *
 * `appDefaultPermissionSetName` above answers "which profile did the app
 * declare"; this answers the question every booter actually has: "what do I
 * hand the `SecurityPlugin` constructor for this config". The difference
 * sounds cosmetic and is not — the second half (`name ? { fallbackPermissionSet:
 * name } : undefined`) is a decision, not a formatting choice, and while it was
 * open-coded at the one call site that had it, the other boot path simply never
 * grew one:
 *
 *   • `objectstack serve` honoured an app's `isDefault` profile.
 *   • `@objectstack/verify`'s `bootStack` constructed a vanilla
 *     `new SecurityPlugin()` and never read `config.permissions`.
 *
 * So an app could declare a profile, ship it to users through the CLI, and have
 * every one of its own tests run against a boot that did not include it. That
 * stayed invisible until #5491 removed `member_default`'s `'*'` wildcard: before
 * it, the floor underneath granted everything anyway, so the fallback was never
 * load-bearing. #5491's Migration section prescribes shipping an `isDefault`
 * profile — a prescription `bootStack` had no way to express.
 *
 * Returning `undefined` (rather than `{ fallbackPermissionSet: undefined }`) is
 * deliberate: it lets the constructor apply its OWN derivation from the
 * built-in sets, which is not the same thing as being told "no fallback". Pass
 * the result straight through — `new SecurityPlugin(appSecurityPluginOptions(config))`
 * — and a caller cannot get the undefined case subtly wrong.
 *
 * Resolves the name through {@link declaredDefaultPermissionSetName} — the
 * flattened top level `serve.ts` has always read, and, for a multi-package
 * artifact, the `packages[]` bodies that carry the same declaration under
 * ADR-0130 D4.
 */
export function appSecurityPluginOptions(
  config: unknown,
): { fallbackPermissionSet: string } | undefined {
  const name = declaredDefaultPermissionSetName(config);
  return name ? { fallbackPermissionSet: name } : undefined;
}
