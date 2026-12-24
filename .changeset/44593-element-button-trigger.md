---
'@object-ui/components': patch
---

A `dropdown-menu`, `popover`, `tooltip` or `hover-card` block opens when its `trigger` is an `element:button` or a `text` node.

Clause-②: no
Metadata-protocol: none

- Before, both drew nothing of what the block puts on its trigger, so a press, a hover or a key did nothing. Now the content opens beside the trigger, and the focus returns to it on close.
- An `element:button` with an `action` runs it once per press and opens the block as well. This includes a menu, which takes the press for itself and leaves the button no click.
- A `text` node as `trigger` is drawn as a plain button, the way a bare string already is, so it can be reached and pressed by key. Elsewhere a `text` node is unchanged.
- An `element:button` now carries the `id`, the `data-` and the `aria-` attributes of its node, as a `button` does, so its `testId` reaches the page.
- No metadata changes.
