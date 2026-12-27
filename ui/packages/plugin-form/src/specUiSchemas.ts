/**
 * The `@objectstack/spec/ui` schema this package judges an authored redirect
 * with, behind one module that is only ever loaded with `import()`
 * (objectstack#40029, objectstack#42813).
 *
 * A static import of a protocol subpath puts that subpath's whole schema graph
 * on every page that can open a form: a bundler places a module by
 * reachability, not by which of its exports run. A form's redirect verdict runs
 * after the submit's write, so it awaits this module too; the value is judged
 * exactly as before, by the spec's own schema, only on demand.
 *
 * ⛔ Never import this module statically: that puts the graph back on the list
 * and record pages' first paint.
 */
export { FormViewSchema } from '@objectstack/spec/ui';
