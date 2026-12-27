---
'@objectstack/spec': minor
'@object-ui/types': minor
---

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered nav-item-data-source-face-refused -->

**BREAKING**: a navigation entry's `dataSource` refuses `face`. The key says what a page element draws while its API binding loads or after it fails. A navigation entry draws nothing for its binding: it is hidden until the read answers. The key used to pass and do nothing; now `defineApp`, `os validate`, `os build` and the metadata save refuse it at the entry's `dataSource` and say to delete it. No published release accepted `face` on a navigation entry, so only an app written against an unreleased build can carry it.

## Migration

FROM `dataSource: { provider: 'api', read: { url }, path, face: 'quiet' }` on a navigation entry TO `dataSource: { provider: 'api', read: { url }, path }`. The fix is to delete `face`; nothing changes on screen. On a page element, `face` is unchanged.

`@objectstack/spec/ui` exports the navigation entry's binding as `NavItemApiDataSourceSchema`, with the type `NavItemApiDataSource`: the page element's `ElementApiDataSourceSchema` without `face`. `@object-ui/types` judges a navigation entry with it.
