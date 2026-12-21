/**
 * The `@objectstack/spec/api` schemas this package parses server answers with,
 * behind one module that is only ever loaded with `import()` (#40029).
 *
 * A static import of a protocol subpath puts that subpath's whole schema graph,
 * and zod with it, on the console's first load: a bundler places a module by
 * reachability, not by which of its exports run. Every reader of these schemas
 * parses an answer it has just awaited, so it awaits this module too; the
 * answer is parsed exactly as before, by the spec's own schema, only on demand.
 *
 * ⛔ Never import this module statically: that puts the graph back on the
 * first load.
 */
export {
  EnsureCustomizationPackageResponseSchema,
  EnsureOrganizationCustomizationPackageResponseSchema,
  GetDataResponseSchema,
  GetMetaItemLayeredResponseSchema,
  GetMetaItemResponseSchema,
  GetPackageCustomizationsResponseSchema,
  MetadataConflictErrorSchema,
} from '@objectstack/spec/api';
