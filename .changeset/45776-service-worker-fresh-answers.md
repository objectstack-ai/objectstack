---
'@object-ui/mobile': patch
'@object-ui/console': patch
---

fix(mobile): a page no longer loses its script files in Chrome 160 and earlier while the service worker answers them from its cache

Clause-②: no
Metadata-protocol: none

In Chrome, Edge and other Chromium browsers up to version 160, a page could now and then lose some of its script files, although the server was fine and the files were in the browser's cache. It then showed "Failed to fetch dynamically imported module", stayed blank, or left out a part. The cause is a Chrome defect, fixed in Chrome 161 ([crbug.com/587018903](https://crbug.com/587018903)).

The Console's service worker, and every worker that `getServiceWorkerSource()` generates, now answers these files in a way that the defect does not reach. In the affected versions a page takes about 60 ms longer. Chrome 161 and later, Firefox and Safari are not affected and work as before. You have nothing to change: the next build carries the new worker.
