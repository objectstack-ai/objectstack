---
'@object-ui/react': patch
'@object-ui/app-shell': patch
---

feat(react): metadata readers can subscribe by selector — `useMetadataSelector`, `useMetadataTypeItems`, `useMetadataTypeStatus` and the `MetadataStoreCtx` store

Clause-②: yes (widening)
Metadata-protocol: none

`MetadataProvider` rebuilt its context value on every change of its cache, so every `useMetadata()` reader re-rendered on every change, whatever it read: a reader of `dashboards` when the object list landed, a reader that only holds `getItem` when the app bundle landed. The provider now also publishes a store on the new `MetadataStoreCtx` (one object for the provider's lifetime, typed `MetadataStore`) that records which metadata types each change touched and wakes its readers after the provider's commit. Three new hooks in `@object-ui/react` read it:

- `useMetadataSelector(select, isEqual?)` returns `select(metadata)` and re-renders only when that answer changes (`Object.is` by default; pass `isEqual` for a selector that builds a new array or object each read).
- `useMetadataTypeItems(type)` returns `getItemsByType(type)` and re-renders only when that type's list changes.
- `useMetadataTypeStatus(type)` returns `getTypeStatus(type)` and re-renders only when it changes.

`useMetadataItem` (`@object-ui/react`), and `useMetadataType` and `useBundledItem` (`@object-ui/app-shell`), now read through the store: an unrelated type landing no longer re-renders their readers. Outside a provider, or under a hand-written `MetadataCtx` value with no store, the hooks read that value and re-render with it, as `useMetadata()` does.

Nothing else changes: `useMetadata()` still re-renders on every store change, and what any hook returns is unchanged.
