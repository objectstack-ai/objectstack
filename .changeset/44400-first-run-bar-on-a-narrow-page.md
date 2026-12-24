---
'@object-ui/console': patch
---

fix(console): the first-run checklist bar on Home is readable on a phone and on a narrow page

Clause-②: no
Metadata-protocol: none

With two steps or fewer left, Home's first-run checklist is one line. On a phone that line squeezed the step names to one character or one word per line, half under their own buttons. A bar with too little room for one line now puts the title and the close button on the first line, each step on a line of its own with its button at the end, and "Show completed" last. Its buttons are 44px high on a phone. Where one line fits, as at 1440px, the bar looks as before; in a right-to-left language its two side paddings are no longer swapped.
