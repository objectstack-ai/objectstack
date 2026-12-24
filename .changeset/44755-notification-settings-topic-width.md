---
'@object-ui/app-shell': patch
---

Account › Notification settings: on a phone the topic column keeps a readable width, whatever length the topic names have.

The column took its width from the longest word in it. With short names, or names in a language that wraps between any two characters, it shrank to a few characters per line. The table already scrolls sideways, so the channel columns stay reachable.
