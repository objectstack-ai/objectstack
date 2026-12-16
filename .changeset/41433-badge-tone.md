---
'@object-ui/components': minor
'@object-ui/types': minor
'@object-ui/app-shell': minor
---

feat(ui): the badge takes a `tone` — neutral, info, success, warning or danger — also from page metadata

Clause-②: yes
Metadata-protocol: added

A status chip picks its colour pair with one prop instead of a run of colour classes. `tone` is drawn from the status pair tokens (a subtle background and its text colour, light and dark), on the badge's own 12px text, 16px line, weight 500 and pill shape. When `tone` is set it alone decides the colours; `variant` keeps its meaning when it is not.

- **`Badge` component** (`@object-ui/components`): `tone` prop, also on `badgeVariants`.
- **`badge` block**: a `tone` input, declared on the strict authoring face; any other word, `error` included, is refused at the parse.
- **`hero` block**: `statusTone` gains `info` and draws through the badge's `tone`, so its five colours are the same tokens.

No existing badge is restyled; a page that sets neither key draws as before, except the hero status chip, whose four existing tones now use the status pair tokens instead of 15% tints of the theme colours.
