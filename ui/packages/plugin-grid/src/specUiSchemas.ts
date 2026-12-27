/**
 * The `@objectstack/spec/ui` schema this package judges a handler's answer
 * with, behind one module that is only ever loaded with `import()`
 * (objectstack#40029, objectstack#42813).
 *
 * A static import of a protocol subpath puts that subpath's whole schema graph
 * on every page that draws a grid: a bundler places a module by reachability,
 * not by which of its exports run. The reader of this schema parses an answer
 * it has just awaited (a bulk action's own result), so it awaits this module
 * too; the answer is parsed exactly as before, by the spec's own schema, only
 * on demand.
 *
 * ⛔ Never import this module statically: that puts the graph back on the
 * list page's first paint.
 */
export { BulkActionResultSchema } from '@objectstack/spec/ui';
