---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Opening an app through its name alias (`/apps/setup`, an old bookmark or a typed address) now lands in one redirect, straight to the app's landing on its one address. The app root used to move onto the address and then redirect to its landing from a location the browser had already left, passing through a landing on the alias that needed a move of its own; a command palette opened in that half second was dropped, or moved the page back to the app's root. An alias root that opens no landing (an empty state, a phone's app home) still moves to the address's root. What any address shows once settled is unchanged.
