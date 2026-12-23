// Types for `vitest-workspace-dist-maps.mjs`, published for the package vitest
// configs that import it. See `vitest-memory-tmp.d.mts` for why this pairing
// exists; `check:declaration-mirrors` holds it in step with the module.

/** The vite plugin that loads the workspace packages' `dist/` bundles without their source maps. */
export function workspaceDistWithoutSourceMaps(): {
  name: string;
  enforce: 'pre';
  load(id: string): Promise<{ code: string; map: { mappings: '' } } | null>;
};
