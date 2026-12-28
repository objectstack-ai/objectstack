---
'@object-ui/components': patch
---

A `dropdown-menu`, `popover`, `tooltip`, `hover-card`, `dialog`, `sheet`, `drawer` or `alert-dialog` block opens when its `trigger` is an `element:button` or a `text` node.

Clause-②: no
Metadata-protocol: none

- Before, an `element:button` drew nothing of what the block puts on its trigger, so a press, a hover or a key did nothing. A `text` node did the same, unless it had a `variant`, `className` or `id`: then a tooltip opened from it. Now the content opens from both, and the focus returns to the trigger on close.
- An `element:button` with an `action` runs it once per press and opens the block as well. This includes a menu, which takes the press for itself and leaves the button no click: there the action runs when the press ends on the button, and not when it ends elsewhere or turns into a scroll.
- A `text` node as `trigger` is drawn as a plain button, the way a bare string already is, so it can be reached and pressed by key. A text with a heading `variant` stays that heading, with the button inside it. Elsewhere a `text` node is unchanged.
- An `element:button` now carries the `id`, the `data-` and the `aria-` attributes of its node, as a `button` does, so its `testId` reaches the page.
- No metadata changes.
