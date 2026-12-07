---
'@object-ui/app-shell': patch
---

fix(console): the route slot's loading skeleton keeps one shape from the first frame to the content, and the app root's landing no longer leaves the content area blank

Clause-②: no
Metadata-protocol: none

Who sees it: anyone opening or refreshing a console app page, an app's root, or `/home`.

- **The skeleton's shape comes from the URL alone.** A page route draws the page skeleton, a dashboard route the dashboard one, a record (or a URL with the record-form overlay open) the detail one, an object's list the grid one. The boot frame, the route slot and the slot's loading fallback all ask the same rule, so the shape no longer changes as the route's metadata lands: a page route used to draw the detail skeleton, then the grid one once the app bundle arrived, then the page. Which metadata the route waits for is unchanged. A page whose definition is still loading once the route's wait is over keeps that same page skeleton in the slot, where it used to show a spinner for a moment before the page.
- **The app root's landing keeps a skeleton up through its redirect.** The hold while the landing is still being decided, and the redirect to the landing, both draw the skeleton of the landing's kind (no longer a fixed grid), so the content area is never empty between the app root and the landing page. Opening `/home` lands through the same redirect.
- A page and the app's root have no skeleton of their own yet: a page draws the detail skeleton and an app root the grid one, as before.
