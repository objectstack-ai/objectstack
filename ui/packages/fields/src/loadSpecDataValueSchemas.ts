/**
 * The one door to `./specDataValueSchemas.js`, the field widgets' value schemas
 * that load on first need (#40029). `loadSpecDataValueSchemas` starts (or
 * joins) the load; `loadedSpecDataValueSchemas` answers the module once it has
 * landed, so a reader that is handed a value after the load judges it
 * synchronously, exactly as when the import was static.
 *
 * A failed load is not remembered: the next call tries again.
 */
export type SpecDataValueSchemas = typeof import('./specDataValueSchemas.js');

let loaded: SpecDataValueSchemas | undefined;
let loading: Promise<SpecDataValueSchemas> | undefined;

export function loadSpecDataValueSchemas(): Promise<SpecDataValueSchemas> {
  loading ??= import('./specDataValueSchemas.js').then(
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

export function loadedSpecDataValueSchemas(): SpecDataValueSchemas | undefined {
  return loaded;
}
