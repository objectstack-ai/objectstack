/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `@object-ui/plugin-grid/core` — the side-effect-free half of this package.
 *
 * The package root registers the grid renderers with `ComponentRegistry` when
 * it is evaluated and statically reaches every grid surface, so a host that
 * imports one small piece from the root keeps all of it in its first load. The
 * console shell mounts the design mode's staged-arrangement provider around
 * every page (objectstack#36820), so it imports that provider from this
 * subpath instead, and the grid renderers still load (and register) only when
 * a grid is drawn.
 *
 * ⛔ Nothing exported here may import a grid renderer, `./index` or a module
 * that registers a component, directly or through a neighbour: the subpath is
 * only worth having while its closure stays this one module. The names here
 * are still exported from the package root, unchanged. A module added to this
 * file's closure also joins the console's `plugin-grid-core` chunk group
 * (`apps/console/vite.config.ts`).
 *
 * The provider and the grid's hook read ONE React context, which is module
 * state: a provider mounted through this subpath reaches the hook the root's
 * `ObjectGrid` calls only because both entries reach the same module. The
 * console resolves both to the one source module, and the published ESM build
 * emits the two entries from one pass with the modules they share in shared
 * files (`vite.es.config.ts`).
 */

export { StagedActionLayoutProvider, useStagedActionLayout } from './stagedActionLayout';
export type { StagedActionLayout, StagedActionLayouts, StagedActionLayoutProviderProps } from './stagedActionLayout';
// objectstack#41645 — the grid's compact row, for a table drawn beside a grid list.
export { OBJECT_GRID_COMPACT_CELL_CLASS, OBJECT_GRID_COMPACT_HEAD_CLASS } from './objectGridCompactRow';
