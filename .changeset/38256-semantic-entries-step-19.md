---
'@objectstack/spec': patch
---

fix(spec): 34 more upgrade-guide entries that first ship in protocol 19 are listed under 19, so `os migrate meta --from 18` shows them and runs their conversions

Clause-②: no
Metadata-protocol: none

Thirty-four ADR-0087 semantic entries were filed under protocol major 18 although none of them shipped in an 18.x release: each landed after `@objectstack/spec` 18.6.0 and first shipped in 19.0.0-next.0. The migration chain from 18 runs only the steps above 18, so an 18.x app upgraded with `os migrate meta --from 18` was never shown these notes. They now sit in the protocol 19 step, with ids and text unchanged, and the 18 → 19 upgrade lists them.

Three of those retirements also carry a D2 conversion from the same window, and they move with their entries: `object-grid-single-click-edit-removed` (an `object-grid` component's `singleClickEdit`), `view-column-state-removed` (a view's `columnState`) and `field-inline-edit-boolean-removed` (a relationship field's boolean `inlineEdit`). Filed under 18, `os migrate meta --from 18` did not apply them, so an 18.x source that still wrote one of those keys came out of the migration with it and was then refused at parse. Under 19 the 18 → 19 migration deletes them. Stored rows already replayed them and are unaffected, and so are built artifacts that declare a protocol range below 19. A built artifact whose range is a bare `^19` and that still carries one of the three keys was refused at ingestion, because the artifact door replays a retired conversion for a `19.0.0` floor only when its step is 19; it is now converted on ingestion instead. The conversions run in the same order as before. The three keys' parse refusals now point at `os migrate meta --from 18` (was `--from 17`), the replay that applies them, and `KnowledgeChunk.metadata`'s tombstone now says it was removed in 19.0.0 (was 18). The four retired-key rows from the same window (`ai/KnowledgeChunk:metadata`, `ui/ObjectGridProps:singleClickEdit`, `ui/ViewItemWire:columnState`, `ui/ViewMetadata:columnState`) move to major 19 too, so those tombstones age from the major that first carries them, and the upgrade text for the four retirements moves from the protocol 18 section to the protocol 19 one. No schema, export or stored row changes. Nothing to migrate.
