---
'@object-ui/components': patch
'@object-ui/types': patch
---

fix(ui): the `avatar` block draws the `shape` and `size` it declares

Clause-②: no
Metadata-protocol: none

An `avatar` accepted `shape: 'circle' | 'square'` and `size: 'sm' | 'default' | 'lg' | 'xl'`, and drew a 40 px circle whatever they said. It now draws them: `square` is a square with rounded corners, its picture and its letters included, and the sizes are 32, 40, 48 and 64 px. A `className` that sets a size or a corner still wins, and the block editor offers both as inputs.

An avatar that sets neither looks as before. One that already sets `shape: 'square'` or a `size` other than `default` changes to what it asks for.
