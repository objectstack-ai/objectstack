/**
 * The `@objectstack/spec/data` value schemas the field widgets judge a value
 * with, behind one module that is only ever loaded with `import()` (#40029).
 *
 * A static import of a protocol subpath puts that subpath's whole schema graph,
 * and zod with it, on the console's first load: a bundler places a module by
 * reachability, not by which of its exports run. These readers judge a value a
 * person has just entered (a location's commit, a location's stored-value rule
 * when the form validates), so they read the schemas through
 * `./loadSpecDataValueSchemas.js`, which loads this module on first need and
 * answers synchronously once it has. Each value is judged exactly as before,
 * by the spec's own schema.
 *
 * ⛔ Never import this module statically: that puts the graph back on the
 * first load.
 */
export { LocationValueSchema, valueSchemaFor } from '@objectstack/spec/data';
