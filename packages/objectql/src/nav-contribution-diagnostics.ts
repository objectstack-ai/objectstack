// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0029 D7 / ADR-0130 — the diagnostic for a `navigationContributions[]`
 * entry whose `group` names no group in the target app (#14553).
 *
 * ## What the platform does, and why this file exists
 *
 * `SchemaRegistry.applyNavContributions` RELOCATES such a contribution to the
 * app's top level and carries on. That is deliberate and unchanged: the merge
 * is a read-time fold precisely so registration order does not matter
 * (`registerAppNavContribution` does not require the target app to exist yet),
 * and a contribution into an OPTIONAL group must keep working. Refusing would
 * trade both away — Option A of the card, not taken.
 *
 * What was wrong is that the relocation was INVISIBLE. The only trace was one
 * `this.log(...)` line gated at `info`/`debug`, so a deployment running at
 * `OS_REGISTRY_LOG=warn` — the level `OS_REGISTRY_LOG` exists to select, and
 * the level this package's own vitest config pins — saw nothing at all while
 * the information architecture silently changed underneath it. For a module
 * split (hotcrm's 17-node navigation conversion) that is the WORSE of the two
 * failures the card weighed: a dropped entry is missing and someone notices; a
 * relocated one is present, passes a smoke test, and sits one level up from
 * where its author put it. A typo'd group id is exactly what an AI author
 * emits, so the failure had to become visible without becoming a refusal.
 *
 * Maintainer ruling, 2026-09-02 (verbatim: 「同意」) — option B: keep the
 * relocation, make the trace a real diagnostic emitted at `warn`, and check the
 * same condition at COMPILE time when both halves are composed into one
 * artifact, where an AI author sees it first.
 *
 * ## One derivation, two halves — the reason this is a module and not two
 * ## call sites
 *
 * The runtime half (`SchemaRegistry.applyNavContributions`) and the
 * compile-time half (`os build`, `packages/cli/src/commands/compile.ts`) must
 * answer "does this group id resolve?" the SAME way. Two copies of the
 * predicate is the drift this card is about, one layer up: a build that says
 * "fine" over a fold that relocates is indistinguishable, to the author, from
 * the silence being fixed here. So {@link findNavGroup} is the single
 * resolution — the registry's own private lookup now delegates to it — and
 * {@link navContributionGroupDiagnostic} is the single message, formatted once
 * by {@link formatNavContributionGroupDiagnostic} so both doors print the same
 * line.
 *
 * ## Why the code is lowercase, and why no ledger entry
 *
 * ADR-0112 D6c, by name: "Diagnostics codes are not error codes." The ADR
 * classifies a record that travels as payload of a success, describes an
 * ARTIFACT rather than a request, carries a severity that can be `warning`, and
 * is never routed to `error.code` — all four true here — as a separate
 * vocabulary that "stays lowercase and out of the ledger". This entry is
 * shaped after the ADR-0038 `BuildIssue` family that D6c names first
 * (`{ severity, artifact, ref, code, message, fix }`,
 * `metadata-protocol/src/build-probes.ts`), which is also what lets one stream
 * carry the runtime and the build finding.
 *
 * The retired-id notice {@link NAV_CONTRIBUTION_GROUP_RENAMED} (#39053) is the
 * same family on the same four tests — payload of a success, an artifact
 * finding, `warning` only, never routed to `error.code` — so everything below
 * holds for it too, including its own classification row.
 *
 * ⛔ So: **no `ERROR_CODE_LEDGER` registration.** What it does need is a
 * CLASSIFICATION row, and which gate wants one was measured rather than
 * assumed — the first guess was wrong in a way worth recording.
 *
 * `check:dispatcher-error-vocabulary` delegates a lowercase literal in an
 * object-literal `code:` position to `check:error-code-casing`, whose
 * `EXEMPT_FILES` list carries the D6/D6b/D6c discrimination for
 * `build-probes.ts` and `metadata-diagnostics.ts`. That delegation does NOT
 * reach this file: the code is exported as a named constant and REFERENCED at
 * the stamp (`code: NAV_CONTRIBUTION_GROUP_MISSING`), which is the
 * `objlitconst` shape, and every lowercase pattern that gate delegates needs a
 * quoted literal beside the token. So `check:error-code-casing` passes this
 * file with no entry — it never sees the value — and
 * `check:dispatcher-error-vocabulary` is the gate that reports it.
 *
 * ⇒ The row lives in `packages/runtime/src/dispatcher-error-vocabulary.ts`,
 * verdict `foreign-vocabulary`, door `none`, carrying the four-test D6c
 * argument above. ⛔ Do not add this file to `EXEMPT_FILES`: that list exempts
 * files from a gate this one does not trip, so an entry there would assert a
 * discrimination nothing is making and hide the real row's absence if it were
 * ever deleted.
 */

/**
 * The diagnostics code for a contribution relocated past a missing group.
 *
 * Exported so consumers branch on the constant instead of re-spelling the
 * literal — the D6c vocabulary is a contract even though it is not the error
 * catalog's.
 */
export const NAV_CONTRIBUTION_GROUP_MISSING = 'nav_contribution_group_missing';

/**
 * The diagnostics code for a contribution that named a RETIRED group id and
 * landed in the group that declares it in `renamedFrom` (#39053).
 *
 * The contribution is not relocated: it lands exactly where its author meant,
 * because the app says which group took that id over. What is left to say is
 * a deprecation notice to the contributing package — the id it names has been
 * replaced, so the package should name the new one before the alias is
 * removed. Same D6c vocabulary as {@link NAV_CONTRIBUTION_GROUP_MISSING}.
 */
export const NAV_CONTRIBUTION_GROUP_RENAMED = 'nav_contribution_group_renamed';

/** One relocated-contribution finding (ADR-0038 BuildIssue family; ADR-0112 D6c). */
export interface NavContributionGroupDiagnostic {
  /** Always {@link NAV_CONTRIBUTION_GROUP_MISSING}. */
  readonly code: typeof NAV_CONTRIBUTION_GROUP_MISSING;
  /** Never `error`: the platform relocates and carries on — no refusal (option A not taken). */
  readonly severity: 'warning';
  /** The app whose navigation tree was changed. */
  readonly app: string;
  /** The contributing package, when the registration carried one. */
  readonly packageId?: string;
  /** The `group` id that resolved to no `type: 'group'` node in {@link app}. */
  readonly group: string;
  /** Ids of the items moved to the app's top level, in contribution order. */
  readonly relocated: readonly string[];
  readonly message: string;
  readonly fix: string;
}

/**
 * One contribution that named a retired group id and landed in the group that
 * took the id over through `renamedFrom` (#39053). Same family as the missing
 * finding; the items are NOT relocated.
 */
export interface NavContributionGroupRenamedDiagnostic {
  /** Always {@link NAV_CONTRIBUTION_GROUP_RENAMED}. */
  readonly code: typeof NAV_CONTRIBUTION_GROUP_RENAMED;
  /** A deprecation notice: the items landed where their author meant. */
  readonly severity: 'warning';
  /** The app whose group answered for the retired id. */
  readonly app: string;
  /** The contributing package, when the registration carried one. */
  readonly packageId?: string;
  /** The retired `group` id the contribution names. */
  readonly group: string;
  /** The id of the group that lists {@link group} in its `renamedFrom`, and that received the items. */
  readonly renamedTo: string;
  /** Ids of the items that landed in {@link renamedTo}, in contribution order. */
  readonly items: readonly string[];
  readonly message: string;
  readonly fix: string;
}

/**
 * Either navigation-contribution finding, discriminated on `code` (#39053).
 *
 * ⛔ A NEW name, and {@link NavContributionGroupDiagnostic} keeps its published
 * meaning — the relocation finding, `relocated` included — because it is the
 * return type of {@link checkNavContributionGroups} and of
 * `SchemaRegistry#getAppNavDiagnostics`; turning that name into this union
 * would break every consumer reading `d.relocated`.
 */
export type NavContributionGroupFinding =
  | NavContributionGroupDiagnostic
  | NavContributionGroupRenamedDiagnostic;

/** The shape this module needs from an app — its name and its nav tree. */
export interface NavGroupHostApp {
  readonly name?: unknown;
  readonly navigation?: unknown;
}

/** The shape this module needs from one contribution. */
export interface NavGroupContribution {
  readonly app?: unknown;
  readonly group?: unknown;
  readonly items?: unknown;
  readonly packageId?: string;
}

/** How an item with no `id` is named in {@link NavContributionGroupDiagnostic.relocated}. */
const UNNAMED_ITEM = '(unnamed)';

/** How a group id resolved: by its own id, or through a group's `renamedFrom`. */
export interface NavGroupResolution {
  /** The `type: 'group'` node the id resolved to. */
  readonly group: Record<string, unknown>;
  /** `id` — the node's own id; `renamedFrom` — a retired id the node declares it took over (#39053). */
  readonly matchedBy: 'id' | 'renamedFrom';
}

/** Depth-first search for a `type: 'group'` node satisfying `match`. */
function findGroupNode(
  items: unknown,
  match: (node: Record<string, unknown>) => boolean,
): Record<string, unknown> | undefined {
  if (!Array.isArray(items)) return undefined;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const node = item as Record<string, unknown>;
    if (node.type === 'group' && match(node)) return node;
    const found = findGroupNode(node.children, match);
    if (found) return found;
  }
  return undefined;
}

/**
 * Resolve a contribution's `group` id against an app's navigation tree.
 *
 * ⚠️ TWO PASSES, and the order is load-bearing: a group whose own id is
 * `groupId` wins over any group that lists `groupId` in `renamedFrom`,
 * wherever the two sit in the tree. An id that is still declared was never
 * renamed away from, so the exact match is the author's group; the spec
 * refuses an app that declares both (`app-nav-group-renamed-from.ts`), and a
 * contributed group cannot shadow a live one through this lookup either.
 *
 * ⚠️ Only `type: 'group'` nodes count, for either pass: an `object`-type nav
 * item that happens to share the id is not a container, so naming it is the
 * same authoring error as naming nothing and must reach the same diagnostic.
 * The registry's fold and `os build` call THIS function, so the two doors
 * cannot disagree about what "the group exists" means.
 */
export function resolveNavGroup(items: unknown, groupId: string): NavGroupResolution | undefined {
  const exact = findGroupNode(items, (node) => node.id === groupId);
  if (exact) return { group: exact, matchedBy: 'id' };
  const renamed = findGroupNode(
    items,
    (node) => Array.isArray(node.renamedFrom) && node.renamedFrom.includes(groupId),
  );
  if (renamed) return { group: renamed, matchedBy: 'renamedFrom' };
  return undefined;
}

/**
 * The `type: 'group'` node a contribution's `group` id lands in — by its own
 * id, else through a group's `renamedFrom` (see {@link resolveNavGroup}).
 */
export function findNavGroup(items: unknown, groupId: string): Record<string, unknown> | undefined {
  return resolveNavGroup(items, groupId)?.group;
}

/** The ids a contribution's items are reported under. */
function relocatedIds(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    const id = (item as { id?: unknown } | null)?.id;
    return typeof id === 'string' && id !== '' ? id : UNNAMED_ITEM;
  });
}

/**
 * Build the diagnostic for one contribution already known to name a missing
 * group. Callers decide reachability (see {@link checkNavContributionGroups}
 * and the registry fold); this only words the finding.
 */
export function navContributionGroupDiagnostic(input: {
  app: string;
  group: string;
  packageId?: string;
  items?: unknown;
}): NavContributionGroupDiagnostic {
  const relocated = relocatedIds(input.items);
  const who = input.packageId ?? '(unknown package)';
  const what = relocated.length === 1 ? '1 navigation item' : `${relocated.length} navigation items`;
  return {
    code: NAV_CONTRIBUTION_GROUP_MISSING,
    severity: 'warning',
    app: input.app,
    ...(input.packageId === undefined ? {} : { packageId: input.packageId }),
    group: input.group,
    relocated,
    message:
      `Package "${who}" contributes ${what} [${relocated.join(', ')}] into group ` +
      `"${input.group}" of app "${input.app}", but that app declares no such group — ` +
      `the item(s) were RELOCATED to the app's top level. Nothing is lost and nothing ` +
      `is refused, but the app's information architecture is not the one that was authored.`,
    fix:
      `Correct the group id to one the app declares as a \`type: "group"\` navigation node, ` +
      `or declare "${input.group}" in app "${input.app}"'s own navigation.`,
  };
}

/**
 * Build the deprecation notice for one contribution that named a retired
 * group id `group` and landed in `renamedTo`, the group declaring it in
 * `renamedFrom` (#39053).
 */
export function navContributionGroupRenamedDiagnostic(input: {
  app: string;
  group: string;
  renamedTo: string;
  packageId?: string;
  items?: unknown;
}): NavContributionGroupRenamedDiagnostic {
  const items = relocatedIds(input.items);
  const who = input.packageId ?? '(unknown package)';
  const what = items.length === 1 ? '1 navigation item' : `${items.length} navigation items`;
  return {
    code: NAV_CONTRIBUTION_GROUP_RENAMED,
    severity: 'warning',
    app: input.app,
    ...(input.packageId === undefined ? {} : { packageId: input.packageId }),
    group: input.group,
    renamedTo: input.renamedTo,
    items,
    message:
      `Package "${who}" contributes ${what} [${items.join(', ')}] into group ` +
      `"${input.group}" of app "${input.app}", a retired group id: group "${input.renamedTo}" ` +
      `took it over (its \`renamedFrom\` lists "${input.group}"), so the item(s) landed there. ` +
      `The retired id is accepted only as an alias.`,
    fix:
      `Change the contribution's \`group\` from "${input.group}" to "${input.renamedTo}".`,
  };
}

/** One line carrying the whole finding — the text both doors print. */
export function formatNavContributionGroupDiagnostic(d: NavContributionGroupFinding): string {
  return `[Registry] [${d.code}] ${d.message} Fix: ${d.fix}`;
}

/**
 * The COMPILE-TIME half: every contribution in one composed artifact whose
 * `group` names no group in the target app.
 *
 * A `group` that is a retired id a group of the target app took over through
 * `renamedFrom` resolves, so it is NOT reported here: its items are not
 * relocated. Its deprecation notice comes from
 * {@link checkNavContributionGroupRenames} (#39053), so this list stays what
 * it was published as — relocations only.
 *
 * ⚠️ A contribution whose target app is NOT among `apps` yields nothing, and
 * that silence is a decision rather than an oversight. A package may legally
 * contribute into an app shipped by a DIFFERENT artifact installed separately —
 * that is what makes the merge a read-time fold in the first place — so the
 * only artifacts this can judge are the ones carrying both halves. Reporting
 * the absent-app case here would refuse the supported cross-artifact case at
 * build time, which is Option A wearing a warning's clothes.
 */
export function checkNavContributionGroups(
  apps: readonly NavGroupHostApp[],
  contributions: readonly NavGroupContribution[],
): NavContributionGroupDiagnostic[] {
  const byName = new Map<string, NavGroupHostApp>();
  for (const app of apps) {
    if (typeof app?.name === 'string' && app.name !== '') byName.set(app.name, app);
  }

  const found: NavContributionGroupDiagnostic[] = [];
  for (const c of contributions) {
    if (typeof c?.app !== 'string' || typeof c?.group !== 'string' || c.group === '') continue;
    if (!Array.isArray(c.items) || c.items.length === 0) continue;
    const target = byName.get(c.app);
    if (!target) continue;
    if (findNavGroup(target.navigation, c.group)) continue;
    found.push(navContributionGroupDiagnostic({
      app: c.app,
      group: c.group,
      ...(c.packageId === undefined ? {} : { packageId: c.packageId }),
      items: c.items,
    }));
  }
  return found;
}

/**
 * [#39053] The COMPILE-TIME deprecation notices: every contribution in one
 * composed artifact whose `group` is a retired id that a group of the target
 * app lists in `renamedFrom`. Its items land in that group, exactly as the
 * registry's fold places them, so this is a notice to the contributing
 * package to name the new id, never a relocation.
 *
 * Same population and the same silences as {@link checkNavContributionGroups}
 * (a target app outside `apps`, a malformed or empty contribution); a `group`
 * matching a group's own id is never reported — the exact id wins.
 */
export function checkNavContributionGroupRenames(
  apps: readonly NavGroupHostApp[],
  contributions: readonly NavGroupContribution[],
): NavContributionGroupRenamedDiagnostic[] {
  const byName = new Map<string, NavGroupHostApp>();
  for (const app of apps) {
    if (typeof app?.name === 'string' && app.name !== '') byName.set(app.name, app);
  }

  const found: NavContributionGroupRenamedDiagnostic[] = [];
  for (const c of contributions) {
    if (typeof c?.app !== 'string' || typeof c?.group !== 'string' || c.group === '') continue;
    if (!Array.isArray(c.items) || c.items.length === 0) continue;
    const target = byName.get(c.app);
    if (!target) continue;
    const resolved = resolveNavGroup(target.navigation, c.group);
    if (resolved?.matchedBy !== 'renamedFrom') continue;
    found.push(navContributionGroupRenamedDiagnostic({
      app: c.app,
      group: c.group,
      renamedTo: String(resolved.group.id),
      ...(c.packageId === undefined ? {} : { packageId: c.packageId }),
      items: c.items,
    }));
  }
  return found;
}
