---
'@object-ui/types': minor
'@object-ui/app-shell': minor
'@object-ui/cli': patch
---

feat(app-shell): `tile-grid` lays tiles out in columns, with a letter fallback and an empty slot; an `avatar-stack` page block; a letter avatar on `hero`

Clause-②: yes (widening)
Metadata-protocol: added

- **`tile-grid` gains three optional props.** `columns` lays the tiles out in columns that fill the row: a count from 1 to 6 at every width, or such counts keyed by breakpoint (`columns: { xs: 3, md: 4 }` draws three on a phone and four from `md`); without it the tiles keep wrapping at 112 px, as before. `fallback: 'letter'` draws the first letter of the label on a tile with no `icon` (the generic icon stays the default). `empty` (a node, or a string drawn as one muted line) is drawn in place of the tiles and the add tile when `items` is an empty list; without it an empty list draws the add tile alone, as before. An `items` hole that resolves to anything but a list now draws the binding's error panel, the way `row-table` does, instead of an empty row of tiles, so a hole naming the wrong member is no longer read as "no apps".
- **`@object-ui/app-shell`: the `avatar-stack` block**, the seventh product-page block, registered under the `app-shell` namespace with the bare `avatar-stack` as its authorable key. `items` is a list of `{ name, src? }`, or one whole `${…}` hole naming such a list in the bound `data`. It draws the first `maxVisible` avatars (5 when omitted), overlapping, then `+N`, where N is `total` (the list's length when omitted) minus the avatars drawn. An avatar is its picture, else the person's initials (`getPersonInitials`) on the launcher tiles' palette colour keyed by the name. `label` is the stack's accessible name. An `items` hole that resolves to anything but a list draws the binding's error panel.
- **`hero` gains `avatar: { name, src? }`**: a round avatar before the heading, the picture at `src`, else the first letter of `name`; either member may be a `${…}` hole.
- **`@object-ui/types`:** the arms (`AvatarStackBlockSchema`, `ProductBlockAvatarSchema`, and the new members of `HeroBlockSchema` and `TileGridBlockSchema`) and their TS twins (`AvatarStackBlockSchema`, `AvatarStackBlockProps`, `ProductBlockAvatar`, `TileGridColumnCount`). Each is strict: a column count outside 1–6, a key outside the six breakpoints, an unknown `fallback`, an avatar with no `name`, a `maxVisible` below 1 or not whole and a negative `total` are refused.
- **`@object-ui/cli`:** `known-schema-types.ts` regenerated with `avatar-stack` and `app-shell:avatar-stack`.

No `@objectstack/spec` change: the type parses through `PageComponentSchema.type`'s open string arm, and `component-type-unknown` claims only colon namespaces. No new locale key.
