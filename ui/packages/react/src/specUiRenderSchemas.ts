/**
 * The `@objectstack/spec/ui` schemas a first render parses with, behind one
 * module that is only ever loaded with `import()` (#40029, ruling 7768968688).
 *
 * A static import of a protocol subpath puts that subpath's whole schema graph
 * on the console's first load: a bundler places a module by reachability, not
 * by which of its exports run. These readers judge a value while a component
 * renders (a page element's API binding, a navigation entry's API binding, the
 * AI inquiry page's copy, the list state a URL carries), so they cannot await
 * the schema. They read it through `useSpecUiRenderSchemas` instead, which
 * suspends until this module has loaded; the console starts loading it
 * (`loadSpecUiRenderSchemas`) at boot for an address that carries list state,
 * and at the first press or key otherwise, so it is usually there before the
 * first render that needs it. Each value is judged exactly as before, by the spec's own
 * schema, before anything is shown.
 *
 * ⛔ Never import this module statically: that puts the graph back on the
 * first load. Read it through `./useSpecUiRenderSchemas.js`.
 */
export {
  AiChatNavParamsSchema,
  ElementApiDataSourceSchema,
  GroupingConfigSchema,
  ListViewSchema,
  ViewFilterRuleSchema,
} from '@objectstack/spec/ui';
