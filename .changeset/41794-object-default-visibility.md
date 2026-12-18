---
"@objectstack/spec": minor
"@objectstack/objectql": minor
"@objectstack/metadata-protocol": minor
"@objectstack/runtime": minor
"@objectstack/plugin-sharing": minor
"@objectstack/plugin-security": minor
---

Clause-②: yes — widens the published `ObjectExtensionSchema` accept set with `sharingModel`; contract L2 at CONTRACT_REVIEW_TIER via the seat
Metadata-protocol: added

An administrator now sets the default record visibility of an installed app's object, tighter or wider than the app's, and record access follows at once (ADR-0168 D3.1).

- `ObjectExtensionSchema` gains `sharingModel`: `private`, `public_read` or `public_read_write` (`controlled_by_parent` is refused). Only the object's paired `.custom` package writes it: any other package is refused at save, restore and draft promotion, by `os validate` / `os build` and at the marketplace install, through the arrangement judge (`judgeExtensionArrangement`), and what reaches the registry past those doors is skipped and named in the boot log. New exports beside it: `CUSTOM_ACCESS_KEYS`, `CUSTOM_SHARING_MODELS`, `extensionAccessKeys`, `isCustomSharingModel`, `objectDefaultVisibilityUnavailability`, `objectDefaultVisibilityUnavailableMessage`, `detailMasterOf`, and `isPlatformObjectSchema` (an `isSystem` object or a `sys_` name), moved here from `@objectstack/plugin-sharing` as the one spelling of that test; `sharing-service.ts` imports and re-exports it unchanged.
- The registry fold applies the pair's value by role (`applyCustomSharingModel`), never as a scalar of the priority merge. A disabled pair serves the app's value. A stored value that is none of the three serves the object `private` until the row is repaired or deleted, never the app's value (ADR-0168 D4.7). On a platform object, an object the app declares `controlled_by_parent` and an object with no owner field the key is refused at save and never applied.
- New door: `GET /api/v1/security/object-default-visibility[/:object]` lists `{ effective, appDefault, adjusted, adjustable, reason }` per installed app object; `PUT /api/v1/security/object-default-visibility/:object` with `{ sharingModel, confirmWidening? }` writes that one key into the pair's published row and into a pending draft of it, never publishing the draft. A value equal to the app's is not stored and an emptied row is deleted; `null` restores the app's value; a widening needs `confirmWidening: true`. A deployment whose metadata protocol cannot ensure the customization package answers `501 NOT_IMPLEMENTED` in the request's language (`object_default_visibility_pair_unsupported`). The caller holds `manage_metadata`. After the save the object's sharing rules are reconciled, and at boot every object served narrower than its app declares it is reconciled too, so a rule shares what it says on existing records.
- The whole-object save that widens a packaged object's default visibility keeps refusing (`owd_widening_forbidden`); its sentence now sends the administrator to Setup → Access overview.
