// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A new dashboard made from the design mode's 「Add menu item」
 * (objectstack#36364): named in the picker, created where the menu is
 * saved, and put in the menu in the place the editor held for it.
 *
 * Where it is saved is the menu's own package (`prepareAppMenuSave`): the
 * app's package when the server lists it writable, else its customization
 * package (ADR-0146 D2, the maintainer's 「定制都进 .custom」; objectstack#35624
 * ruling C). Where no such package can be had the menu cannot be saved
 * either, so nothing is created: there is no package-less fallback here.
 *
 * The order is what keeps a refused save from leaving anything behind:
 *
 * 1. every check of the menu save is made first, and nothing is written
 *    before they pass;
 * 2. the item is created, empty, and published in that package
 *    (`saveDashboardInPlace`), so everyone the menu shows it to finds it,
 *    never a missing one; its toast leaves out the reminder that it is empty
 *    ({@link NEW_ITEM_SEED_FINDING});
 * 3. the menu is written and published (`writeAppMenu`), the new entry and
 *    every other staged menu edit with it;
 * 4. when the menu is refused, the item made in step 2 is removed again
 *    (the item's delete in its package), and the refusal is said. Should that
 *    removal be refused too, the refusal says the item was left.
 *
 * Only a dashboard is created here, from its name alone. A report is never
 * made from the design mode (objectstack#36692): it is made from the reports
 * index, with its own Save, and the menu then links it.
 *
 * @module
 */

import { emitMetadataRefresh } from '../assistant/assistantBus.js';
import { withExpectedAdvisory } from '../providers/saveAdvisoryToast.js';
import { slugify } from '../views/metadata-admin/createDerive.js';
import { loadHanRomanizer, romanizeHan, romanizerPending } from '../views/metadata-admin/romanizeHan.js';
import { saveDashboardInPlace } from '../views/runtime-metadata-persistence.js';
import { isRuntimeCreateTaken } from '../views/runtimeCreateTaken.js';
import {
  prepareAppMenuSave,
  writeAppMenu,
  type AppMenuSaveDoors,
  type AppMenuSaveInput,
  type AppMenuSaveTexts,
} from './designModeMenuSave.js';

/** The kinds of thing the picker creates from a name alone. */
export const NEW_MENU_ITEM_KINDS = ['dashboard'] as const;
export type NewMenuItemKind = (typeof NEW_MENU_ITEM_KINDS)[number];

export function isNewMenuItemKind(kind: string): kind is NewMenuItemKind {
  return (NEW_MENU_ITEM_KINDS as readonly string[]).includes(kind);
}

/** The thing to create: its kind, its machine name and the name the reader gave it. */
export interface NewMenuItem {
  readonly kind: NewMenuItemKind;
  readonly name: string;
  readonly label: string;
}

/** The sentences a refused create is said with, in the viewer's language. */
export interface NewMenuItemTexts extends AppMenuSaveTexts {
  /** A draft is already pending under the new item's name. */
  readonly itemPendingDraft: string;
  /** The menu was refused and the item created for it could not be removed; `{{name}}` is its name. */
  readonly itemLeft: string;
  /**
   * objectstack#40125 — the package already holds an item of the new item's
   * name (published or a pending draft), so nothing was created: the Studio
   * taken-name sentence for `name` in `packageId`.
   */
  readonly itemTaken: (name: string, packageId: string) => Promise<string>;
}

/** The longest machine name the generator writes, before a numeric suffix. */
const NAME_MAX = 48;

/**
 * A machine name for a new `kind` named `label`: the name's snake_case form
 * (a Chinese name through its pinyin, `romanizeHan`), else the kind, made
 * unique against `taken` with a `_2`, `_3`, … suffix.
 */
export function uniqueItemName(kind: NewMenuItemKind, label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let base = slugify(romanizeHan(label)).slice(0, NAME_MAX).replace(/_+$/g, '');
  if (!/^[a-z_][a-z0-9_]*$/.test(base)) base = kind;
  if (!used.has(base)) return base;
  for (let i = 2; i < 10_000; i += 1) {
    const candidate = `${base}_${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${base}_${Date.now().toString(36)}`;
}

/** How many names {@link freeItemName} asks the server about before it gives up. */
const NAME_TRIES = 20;

/**
 * A machine name for a new `kind` named `label` that no item of that kind
 * holds, in any package: each candidate ({@link uniqueItemName}, `taken`
 * left out) is read by name, and a name the read finds is passed over. A
 * read that fails is thrown: a name that could not be checked is not used,
 * since saving over an existing item would publish over it. A Chinese name
 * waits for the pinyin dictionary first, so its machine name reads as it.
 */
export async function freeItemName(
  kind: NewMenuItemKind,
  label: string,
  taken: Iterable<string>,
  client: { get: (type: string, name: string) => Promise<unknown> },
): Promise<string> {
  if (romanizerPending(label)) await loadHanRomanizer();
  const used = new Set(taken);
  for (let i = 0; i < NAME_TRIES; i += 1) {
    const candidate = uniqueItemName(kind, label, used);
    if ((await client.get(kind, candidate)) == null) return candidate;
    used.add(candidate);
  }
  throw new Error(`No free ${kind} name was found for "${label}".`);
}

/** The body a new `kind` is created with: an empty dashboard. */
export function newItemBody(item: NewMenuItem): Record<string, unknown> {
  return { name: item.name, label: item.label, widgets: [] };
}

/**
 * The one finding the empty body causes when it is published: the runtime
 * authoring gate's reminder that a dashboard has no card
 * (`@objectstack/lint`'s `DASHBOARD_WITHOUT_WIDGETS`). The create opens the
 * dashboard in edit on that empty canvas, so its publish does not toast it
 * (objectstack#39427, ruling record 7406157162). The door still returns it,
 * and a later publish of the dashboard while it is still empty (the on-page
 * editor's Save, an API, CLI or AI publish) still reports it.
 */
export const NEW_ITEM_SEED_FINDING = 'dashboard-without-widgets';

/**
 * Create `item`, then save the menu edits that turned `served` into
 * `navigation` (the new item's entry among them), in that order and in the
 * same package; when the menu is refused, the item is removed again.
 */
export async function saveAppMenuWithNewItem(
  input: AppMenuSaveInput & { item: NewMenuItem },
  texts: NewMenuItemTexts,
  doors: AppMenuSaveDoors,
): Promise<void> {
  const { item } = input;
  const prepared = await prepareAppMenuSave(input, texts, doors);
  let outcome: Awaited<ReturnType<typeof saveDashboardInPlace>>;
  try {
    outcome = await withExpectedAdvisory(
      { door: 'publish', type: item.kind, name: item.name, rule: NEW_ITEM_SEED_FINDING },
      () =>
        saveDashboardInPlace(
          item.name,
          newItemBody(item),
          { kind: 'package', packageId: prepared.target },
          // objectstack#40125 — a create: a name the menu's package holds is refused, never published over.
          { metadataClient: doors.client, createOnly: true },
        ),
    );
  } catch (err) {
    if (!isRuntimeCreateTaken(err)) throw err;
    throw Object.assign(new Error(await texts.itemTaken(item.name, prepared.target)), { cause: err });
  }
  if (outcome === 'pending-draft') throw new Error(texts.itemPendingDraft);
  try {
    await writeAppMenu(prepared, texts, doors);
  } catch (err) {
    try {
      await doors.client.reset(item.kind, item.name, { packageId: prepared.target });
    } catch (removeErr) {
      console.error(`[design-mode] the ${item.kind} "${item.name}" created for a refused menu was left:`, removeErr);
      const reason = err instanceof Error ? err.message : String(err);
      throw Object.assign(new Error(`${reason} ${texts.itemLeft}`), { cause: err });
    } finally {
      emitMetadataRefresh();
    }
    throw err;
  }
}
