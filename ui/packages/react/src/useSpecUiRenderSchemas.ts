/**
 * The loader and the suspending read of `./specUiRenderSchemas.js`, the
 * `@objectstack/spec/ui` schemas a first render parses with (#40029, ruling
 * 7768968688).
 *
 * The module is loaded once, with `import()`, and kept: the first call to
 * {@link loadSpecUiRenderSchemas} starts the load (the console calls it at
 * boot or at the first press or key, without awaiting it), and every later call
 * answers the same promise. A
 * load that fails is forgotten, so the next read asks again.
 *
 * A render that needs a schema reads it through {@link useSpecUiRenderSchemas}:
 * the schemas once they have loaded, otherwise the render suspends on the
 * load and the nearest `<Suspense>` shows its fallback until it settles. Nothing
 * is judged without the schema, and nothing is shown before it is judged.
 */

/** The schemas `./specUiRenderSchemas.js` serves. */
export type SpecUiRenderSchemas = typeof import('./specUiRenderSchemas.js');

let loaded: SpecUiRenderSchemas | undefined;
let loading: Promise<SpecUiRenderSchemas> | undefined;

/**
 * Load the first-render schemas, or answer the load already started. Rejects
 * when the chunk cannot be loaded; the next call tries again.
 */
export function loadSpecUiRenderSchemas(): Promise<SpecUiRenderSchemas> {
  loading ??= import('./specUiRenderSchemas.js').then(
    (schemas) => {
      loaded = schemas;
      return schemas;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/** The first-render schemas when they have loaded, otherwise `undefined`. Never starts a load. */
export function loadedSpecUiRenderSchemas(): SpecUiRenderSchemas | undefined {
  return loaded;
}

/**
 * The first-render schemas, for a component or hook that judges a value while
 * it renders. Suspends until they have loaded: the render throws the load to
 * the nearest `<Suspense>`, which draws its fallback and renders again once
 * the load has settled. A failed load is thrown to the nearest error boundary
 * on that next render.
 *
 * It throws the load rather than calling React's `use()`: a render that read
 * a loaded value through `use()` would have to keep calling it on every later
 * render, and a render that has the schemas needs nothing from React.
 */
export function useSpecUiRenderSchemas(): SpecUiRenderSchemas {
  return loaded ?? suspendOnLoad();
}

/**
 * {@link useSpecUiRenderSchemas} for a render that needs the schemas only for
 * some values: suspends when `needed`, and answers `undefined` without waiting
 * otherwise. A node without an API binding, or navigation that declares none,
 * never waits for the load.
 */
export function useSpecUiRenderSchemasWhen(needed: boolean): SpecUiRenderSchemas | undefined {
  if (!needed) return undefined;
  return loaded ?? suspendOnLoad();
}

/** The last load that failed, thrown once to the render that asks next. */
let failure: { error: unknown } | undefined;

function suspendOnLoad(): never {
  if (failure) {
    const { error } = failure;
    failure = undefined;
    throw error;
  }
  throw loadSpecUiRenderSchemas().catch((error: unknown) => {
    failure = { error };
  });
}
