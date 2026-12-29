// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home's own blocks (`workbench:*`), as the page editor names
 * them (objectstack#46560).
 *
 * The home draws these itself, from the signed-in person's own data, and they
 * are in no component registry: outside the home there is nothing to draw. So
 * the editor shows each one as a named card, and offers them only on the home.
 *
 * The ids are the home's `WORKBENCH_HOME_BLOCK_TYPES`, written out so the
 * editor does not load the home's code; `home-block-types.test.tsx` holds the
 * two lists equal.
 */

import {
  Activity,
  Bot,
  CalendarCheck,
  CircleCheckBig,
  FilePen,
  Hand,
  History,
  LayoutGrid,
  MessageCircleQuestion,
  Rocket,
  type LucideIcon,
} from 'lucide-react';

export type HomeBlockTypeId =
  | 'workbench:greeting' | 'workbench:ask' | 'workbench:apps' | 'workbench:today'
  | 'workbench:tasks' | 'workbench:recent' | 'workbench:start' | 'workbench:drafts'
  | 'workbench:activity' | 'workbench:connect-assistant';

export interface HomeBlockMeta {
  /** Designer catalogue key of the block's name. */
  labelKey: string;
  Icon: LucideIcon;
}

export const HOME_BLOCK_META: Readonly<Record<HomeBlockTypeId, HomeBlockMeta>> = {
  'workbench:greeting': { labelKey: 'engine.pageBlockCanvas.home.greeting', Icon: Hand },
  'workbench:ask': { labelKey: 'engine.pageBlockCanvas.home.ask', Icon: MessageCircleQuestion },
  'workbench:apps': { labelKey: 'engine.pageBlockCanvas.home.apps', Icon: LayoutGrid },
  'workbench:today': { labelKey: 'engine.pageBlockCanvas.home.today', Icon: CalendarCheck },
  'workbench:tasks': { labelKey: 'engine.pageBlockCanvas.home.tasks', Icon: CircleCheckBig },
  'workbench:recent': { labelKey: 'engine.pageBlockCanvas.home.recent', Icon: History },
  'workbench:start': { labelKey: 'engine.pageBlockCanvas.home.start', Icon: Rocket },
  'workbench:drafts': { labelKey: 'engine.pageBlockCanvas.home.drafts', Icon: FilePen },
  'workbench:activity': { labelKey: 'engine.pageBlockCanvas.home.activity', Icon: Activity },
  'workbench:connect-assistant': { labelKey: 'engine.pageBlockCanvas.home.connectAssistant', Icon: Bot },
};

const HOME_PAGE_NAME = 'workbench_home';

/** The meta of a home block's type, or undefined for any other type. */
export function homeBlockMeta(type: unknown): HomeBlockMeta | undefined {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(HOME_BLOCK_META, type)
    ? HOME_BLOCK_META[type as HomeBlockTypeId]
    : undefined;
}

/** The types of a page's region blocks, the only level the home draws its own at. */
function regionBlockTypes(page: unknown): unknown[] {
  const regions = (page as { regions?: unknown } | null | undefined)?.regions;
  if (!Array.isArray(regions)) return [];
  return regions.flatMap((region) => {
    const components = (region as { components?: unknown } | null)?.components;
    return Array.isArray(components) ? components.map((c) => (c as { type?: unknown } | null)?.type) : [];
  });
}

/** Whether a page draws any home block, so its preview is the canvas's cards. */
export function pageDrawsHomeBlocks(page: unknown): boolean {
  return regionBlockTypes(page).some((type) => homeBlockMeta(type) !== undefined);
}

/**
 * The home blocks "Add block" offers on a page: on the home, the ones it does
 * not have, so a deleted one can be put back; on any other page, none.
 */
export function offeredHomeBlocks(page: unknown): HomeBlockTypeId[] {
  if ((page as { name?: unknown } | null | undefined)?.name !== HOME_PAGE_NAME && !pageDrawsHomeBlocks(page)) return [];
  const present = new Set(regionBlockTypes(page));
  return (Object.keys(HOME_BLOCK_META) as HomeBlockTypeId[]).filter((type) => !present.has(type));
}
