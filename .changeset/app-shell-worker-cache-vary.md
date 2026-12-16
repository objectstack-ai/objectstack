---
'@object-ui/mobile': patch
---

fix(mobile): the app-shell service worker serves cached assets when the server answers `Vary: Origin`

Clause-②: no
Metadata-protocol: none

The `'app-shell'` worker from `getServiceWorkerSource()` answers hashed assets cache-first, and a page can post the files it loaded for the worker to cache. A page's module requests carry an `Origin` header. When the server answered `Vary: Origin` (vite preview does), the worker looked assets up by the page's request while the message handler stored and looked them up by bare URL, so the two never matched: in Chromium, which keeps one entry per URL, each writer replaced the other's entry, and every page load fetched about 300 assets from the network again while the cache never served one.

The worker now keys every cache entry by its URL string and reads the cache with `ignoreVary`. A cached asset is served on the next load, and a reload fetches no asset the cache already holds. Regenerate the worker file to pick this up; its cache name is unchanged.
