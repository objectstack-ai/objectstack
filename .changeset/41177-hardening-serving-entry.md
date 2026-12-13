---
'@objectstack/hono': patch
---

docs(hono): the README's "Embed into an existing Hono app" example now serves the API

Clause-②: no
Metadata-protocol: none

The README embedded ObjectStack into an existing Hono app with `app.use('/api/*', objectStackMiddleware(kernel))`. That middleware only puts the kernel on the request context and answers no request, so an app copied from the example answered 404 to every API call. The example now mounts the app `createHonoApp` builds with `app.route('/', createHonoApp({ kernel, prefix: '/api' }))`, after any middleware of your own, and the Key Exports table describes `objectStackMiddleware` as what it is. The same correction is made to the per-class rate-limit recipe in `docs/HARDENING.md`. No code changes.
