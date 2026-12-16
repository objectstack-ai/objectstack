/**
 * The `@objectstack/spec/ui` schemas this app parses with, behind one module
 * that is only ever loaded with `import()` (#40029).
 *
 * A static import of a protocol subpath puts that subpath's whole schema graph
 * on the console's first load: a bundler places a module by reachability, not
 * by which of its exports run. Every reader of these schemas asks its question
 * after an awaited step (a form's redirect verdict runs after the submit's
 * write), so it awaits this module too; the value is judged exactly as before,
 * by the spec's own schema, only on demand.
 *
 * ⛔ Never import this module statically: that puts the graph back on the
 * first load.
 */
export { FormViewSchema } from '@objectstack/spec/ui';
