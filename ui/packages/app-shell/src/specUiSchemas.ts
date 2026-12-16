/**
 * The `@objectstack/spec/ui` schemas this package judges stored metadata with,
 * behind one module that is only ever loaded with `import()` (#40029).
 *
 * A static import of a protocol subpath puts that subpath's whole schema graph
 * on the console's first load: a bundler places a module by reachability, not
 * by which of its exports run. Every reader of these schemas judges a value on
 * a path that already waits (an action's param dialog is built inside the
 * runner's async handler), so it awaits this module too; the value is judged
 * exactly as before, by the spec's own schema, only on demand.
 *
 * ⛔ Never import this module statically: that puts the graph back on the
 * first load.
 */
export { ActionSchema } from '@objectstack/spec/ui';
