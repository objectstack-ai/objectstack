---
'@objectstack/spec': patch
'@objectstack/observability': patch
'@objectstack/plugin-hono-server': patch
'@objectstack/hono': patch
'@objectstack/runtime': patch
'@objectstack/service-settings': patch
---

fix(http): every request has one id, and a settings change or reset records it

Clause-②: yes (widening)
Metadata-protocol: none

A setting changed or reset over HTTP never recorded which request did it:
`request_id` on `sys_setting_audit` and `sys_platform_setting_audit` stayed
empty, and the `config_change` row of `sys_audit_log` carried no `requestId`.
The request had no id to record, because only the runtime dispatcher's own
routes got one.

- `@objectstack/plugin-hono-server` now makes the id, once per request, for
  every route it serves. Every answer carries `X-Request-Id` (the settings and
  data APIs, raw mounts, refusals and 404s included), and a handler or a
  middleware reads it as `req.requestId`. An app built with `createHonoApp`
  (`@objectstack/hono`) answers `X-Request-Id` by the same rule, always on that
  header. A request that passes both keeps one id.
- Both settings audits record that id, and so does the log line of a settings
  route that fails with a 5xx.
- `IHttpRequest.requestId` and `IHttpServer.configureRequestId` are new and
  optional in `@objectstack/spec/contracts`. A transport that implements
  neither is served as before: the dispatcher makes ids for its own routes.
- `observability.requestIdHeader` and `observability.generateRequestId` now
  apply to every route of the main server, not only to the dispatcher's.

**An id of 129 to 200 characters is now replaced.** A caller's `X-Request-Id`
used to be accepted up to 200 characters; the limit is now 128, the width of
the columns that store it. A longer one is replaced whole by a new id, never
cut, so read the id back from the response header. What a custom
`generateRequestId` returns is held to the same rule (128 characters of
`A-Za-z0-9._:-`), and a value outside it, or a throw, gives way to the default.
