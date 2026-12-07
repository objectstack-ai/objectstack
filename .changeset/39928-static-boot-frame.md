---
'@object-ui/console': patch
'@object-ui/app-shell': patch
---

fix(console): the first frame of a page load is the product's logo on a cold start and the console's empty shell on an app route, with no database icon anywhere

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who opens or refreshes the console.

- **Cold start** (a first open, sign-in, any route outside an app, and `/` or `/home` before any app has been opened in this browser or on a phone): the first frame is the product's logo, centred, with nothing written under it. The logo is the deployment's `branding.logoUrl` when one is configured (remembered from the last load, so it is there from the first frame), else the ObjectOS mark. A short progress bar appears under it only once the frame has been on screen for 300 ms, and it moves only when a real boot step lands: the session read, the organization list, and the decision of where the boot goes. It never loops.
- **Warm start on an app route** (`/apps/...`): the first frame, drawn before any script arrives, is the console's empty shell: the sidebar (or the phone's top bar), the top bar and the route's skeleton, grey bars only. It names no app and shows no app colour, so a different person signing in on the same browser sees nothing of the last one's apps. The shell React draws next has the same boxes.
- **No database icon.** The old pre-load splash and the loading screen both drew a database icon; neither does now.
- **The app root remembers its landing's shape.** Opening an app's root records which kind of view its landing opened (a list, a record, a page, a dashboard or the workbench home), one word in local storage. On the next load, from 768 px up, an app's root and `/` and `/home` (which land in an app's root) draw that shape from the first frame, in the static frame and in every frame React draws after it, so the screen keeps one shape until the content lands. A phone's app root is its menu and keeps its own frame.
- **The docs portal waits inside its frame.** While a docs page's code loads, the portal's frame stays up with a page-shaped skeleton in it instead of the full-screen loading screen. The loading screen stays only where no frame is drawn (a shared-record link, the developer harness pages).
- **Dark theme on the first frame.** The pre-load frame read the theme from a storage key the console never writes, so a user who chose dark explicitly on a light OS saw a light first frame. It now reads the console's own key.
