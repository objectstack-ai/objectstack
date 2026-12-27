// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The Workers runtime has no `node:perf_hooks` module; its global `performance` is the part the import chain names. */
export const performance = globalThis.performance;
export default { performance };
