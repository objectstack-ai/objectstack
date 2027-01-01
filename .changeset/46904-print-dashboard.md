---
"@object-ui/app-shell": patch
"@object-ui/plugin-dashboard": patch
---

Clause-②: no
Metadata-protocol: none

A printed dashboard no longer hides numbers.

- The notice about positions that nobody holds yet does not print. It lay over two or three table rows on every sheet. The action result panel, the button that opens the chat, and a phone's bottom bar and create button do not print either.
- A table tile takes the full width of the sheet, whatever its width on screen, and a table that is still too wide wraps its cells. In a half-width tile the last columns printed under the card beside it. The last rows of a long table that is not bound to a dataset no longer print under the next card.
