// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39053] The `renamedFrom` refusals of a navigation group
 * (`GroupNavItemSchema`) and of a whole app (`AppSchema`).
 *
 * `renamedFrom` lists the group ids a group took over, so a
 * `navigationContributions[]` entry that still names a retired id lands in
 * the group that replaced it (`@objectstack/objectql`'s `resolveNavGroup`,
 * read by the registry's fold and by `os build` / `os validate` alike). The
 * key and its grammar follow the field and position precedents
 * (`data/field.zod.ts`, `identity/position.zod.ts`); this module carries the
 * rules that make each entry honest. Its own module, and not re-exported from
 * `ui/index.ts`: the public surface is the key itself.
 *
 * Two rules one group can judge alone ({@link refuseSelfGroupRenamedFrom}):
 * an entry is not the group's own id, and no entry repeats. Three rules only
 * the app can judge ({@link checkAppNavGroupRenamedFrom}): an entry is not an
 * id an entry of the app still declares (a live id was never renamed away
 * from, and the resolver would never reach the alias — an exact id wins), no
 * two groups claim the same old id (the resolver could not say which one a
 * contribution meant), and no group inside `areas[].navigation` declares the
 * key (contributions fold into the app's `navigation` only, so the alias
 * there would never be read).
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

/**
 * The two `renamedFrom` rules one group can judge alone: an entry is not the
 * group's own id, and no entry repeats. One located issue per offending entry
 * at `['renamedFrom', i]`. Entries failing the id grammar are the grammar's to
 * refuse and are skipped here.
 */
export function refuseSelfGroupRenamedFrom(group: unknown, ctx: z.RefinementCtx): void {
  if (!group || typeof group !== 'object') return;
  const { id, renamedFrom } = group as { id?: unknown; renamedFrom?: unknown };
  if (!Array.isArray(renamedFrom)) return;
  const own = typeof id === 'string' ? id : '<unnamed>';
  const seen = new Set<string>();
  renamedFrom.forEach((entry: unknown, i: number) => {
    if (!isNavId(entry)) return;
    const refuse = (reason: string): void => {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['renamedFrom', i],
        message: `Navigation group \`${own}\` declares \`renamedFrom\` entry '${entry}', ${reason} ${GROUP_RENAMED_FROM_PRESCRIPTION}`,
      });
    };
    if (entry === id) {
      refuse("which is the group's own id: a group is not renamed from itself.");
      return;
    }
    if (seen.has(entry)) {
      refuse('which an earlier entry of the same list already names.');
      return;
    }
    seen.add(entry);
  });
}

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
 * The three `renamedFrom` rules only the whole app can judge — see the module
 * docblock. Located at `[...path to the group, 'renamedFrom', i]`.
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
    node.renamedFrom.forEach((entry: unknown, i: number) => {
      if (!isNavId(entry) || entry === node.id) return; // the grammar's, or the group rule's
      const at = [...path, 'renamedFrom', i];
      if (liveIds.has(entry)) {
        issue(at, `Navigation group \`${own}\` declares \`renamedFrom\` entry '${entry}', but this app still declares a navigation entry with that id, so nothing was renamed away from it and a contribution naming it lands on that entry's id, never here.`);
        return;
      }
      const earlier = claimedBy.get(entry);
      if (earlier !== undefined && earlier !== own) {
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
