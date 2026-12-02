// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39053] The `renamedFrom` refusals of a navigation group
 * (`GroupNavItemSchema.renamedFrom`), judged on the whole app (`AppSchema`).
 *
 * `renamedFrom` lists the group ids a group took over, so a
 * `navigationContributions[]` entry that still names a retired id lands in
 * the group that replaced it (`@objectstack/objectql`'s `resolveNavGroup`,
 * read by the registry's fold and by `os build` / `os validate` alike). The
 * key and its grammar follow the field and position precedents
 * (`data/field.zod.ts`, `identity/position.zod.ts`); this module carries the
 * rules that make each entry honest. Its own module, re-exported from
 * `ui/index.ts` like the other app-level checks (`checkAppSingleAiChatEntry`),
 * so a mirror of `AppSchema` (objectui's `AppComponentSchema`) chains this same
 * function instead of restating it.
 *
 * Five rules, all judged by {@link checkAppNavGroupRenamedFrom} on the whole
 * app: an entry is not the group's own id, no entry of one list repeats, an
 * entry is not an id an entry of the app still declares (a live id was never
 * renamed away from, and the resolver would never reach the alias — an exact
 * id wins), no two groups claim the same old id (the resolver could not say
 * which one a contribution meant), and no group inside `areas[].navigation`
 * declares the key (contributions fold into the app's `navigation` only, so
 * the alias there would never be read).
 *
 * ⚠️ Why the two per-group rules are not a refinement on the group branch of
 * `NavigationItemSchema`: a refinement there is a NEW site in
 * `dropped-refinements.baseline.json` under every schema that embeds a nav
 * item, and that ledger only shrinks. `AppSchema`
 * already carries refinements at its root, so judging all five there adds no
 * site. What that leaves unjudged is a group contributed through
 * `navigationContributions[]` — and for it both per-group rules are harmless:
 * its own id is found by the exact pass first, and a repeat names the same
 * group twice.
 */

import { z } from 'zod';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';

/** Is `entry` a nav id (`SnakeCaseIdentifierSchema`, the grammar of a nav item's `id`)? */
const isNavId = (entry: unknown): entry is string => SnakeCaseIdentifierSchema.safeParse(entry).success;

/** The rule every `renamedFrom` refusal ends with. */
const GROUP_RENAMED_FROM_PRESCRIPTION =
  '`renamedFrom` lists the ids this navigation group replaced, so a navigation contribution that still names '
  + "one lands here: each once, never the group's own id, never an id another entry of the app still declares, "
  + 'never an old id another group also claims, and only on groups in the app\'s `navigation` (contributions '
  + 'never fold into `areas`).';

/** One nav node met on the walk, with the path the issue is located at. */
interface WalkedNode {
  readonly node: { id?: unknown; type?: unknown; renamedFrom?: unknown };
  readonly path: (string | number)[];
}

/** Every nav node under `items`, depth first, each with its path from the app root. */
function walkNav(items: unknown, path: (string | number)[], into: WalkedNode[]): void {
  if (!Array.isArray(items)) return;
  items.forEach((item: unknown, i: number) => {
    if (!item || typeof item !== 'object') return;
    const node = item as WalkedNode['node'] & { children?: unknown };
    const at = [...path, i];
    into.push({ node, path: at });
    walkNav(node.children, [...at, 'children'], into);
  });
}

/**
 * The five `renamedFrom` rules — see the module docblock. Located at
 * `[...path to the group, 'renamedFrom', i]` (an `areas` group at
 * `[...path, 'renamedFrom']`). Entries failing the id grammar are the
 * grammar's to refuse and are skipped here.
 */
export function checkAppNavGroupRenamedFrom(app: unknown, ctx: z.RefinementCtx): void {
  if (!app || typeof app !== 'object') return;
  const { navigation, areas } = app as { navigation?: unknown; areas?: unknown };

  const nodes: WalkedNode[] = [];
  walkNav(navigation, ['navigation'], nodes);
  const areaNodes: WalkedNode[] = [];
  if (Array.isArray(areas)) {
    areas.forEach((area: unknown, a: number) => {
      if (area && typeof area === 'object') {
        walkNav((area as { navigation?: unknown }).navigation, ['areas', a, 'navigation'], areaNodes);
      }
    });
  }

  const liveIds = new Set<string>();
  for (const { node } of [...nodes, ...areaNodes]) {
    if (typeof node.id === 'string') liveIds.add(node.id);
  }

  const issue = (path: (string | number)[], message: string): void => {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: `${message} ${GROUP_RENAMED_FROM_PRESCRIPTION}` });
  };

  const claimedBy = new Map<string, string>();
  for (const { node, path } of nodes) {
    if (node.type !== 'group' || !Array.isArray(node.renamedFrom)) continue;
    const own = typeof node.id === 'string' ? node.id : '<unnamed>';
    const seen = new Set<string>();
    node.renamedFrom.forEach((entry: unknown, i: number) => {
      if (!isNavId(entry)) return;
      const at = [...path, 'renamedFrom', i];
      if (entry === node.id) {
        issue(at, `Navigation group \`${own}\` declares \`renamedFrom\` entry '${entry}', which is the group's own id: a group is not renamed from itself.`);
        return;
      }
      if (seen.has(entry)) {
        issue(at, `Navigation group \`${own}\` declares \`renamedFrom\` entry '${entry}', which an earlier entry of the same list already names.`);
        return;
      }
      seen.add(entry);
      if (liveIds.has(entry)) {
        issue(at, `Navigation group \`${own}\` declares \`renamedFrom\` entry '${entry}', but this app still declares a navigation entry with that id, so nothing was renamed away from it and a contribution naming it lands on that entry's id, never here.`);
        return;
      }
      const earlier = claimedBy.get(entry);
      if (earlier !== undefined) {
        issue(at, `Navigation group \`${own}\` declares \`renamedFrom\` entry '${entry}', which group \`${earlier}\` already claims, so a contribution naming it could not say which group it meant.`);
        return;
      }
      claimedBy.set(entry, own);
    });
  }

  for (const { node, path } of areaNodes) {
    if (node.type !== 'group' || node.renamedFrom === undefined) continue;
    const own = typeof node.id === 'string' ? node.id : '<unnamed>';
    issue([...path, 'renamedFrom'], `Navigation group \`${own}\` sits in \`areas[].navigation\` and declares \`renamedFrom\`, which nothing would read there: navigation contributions fold into the app's \`navigation\` only. Move the group to \`navigation\`, or drop the key.`);
  }
}
