---
name: objectstack-api
description: >
  Design the server-side API surface that an ObjectStack runtime exposes —
  REST endpoints, auth providers, realtime channels, error envelopes,
  batch contracts. Use when the user is adding `*.endpoint.ts`,
  configuring auth providers, defining custom routes, or extending the
  REST generator. Do not use for: consuming an ObjectStack API from
  a client (that is just standard HTTP — no skill needed); the auto-generated
  CRUD endpoints (those follow from objectstack-data); request-side query
  syntax (see objectstack-query). CEL expressions in route guards or auth
  predicates: load objectstack-formula alongside.
license: Apache-2.0
compatibility: Requires @objectstack/spec 19.x (Zod v4 schemas)
metadata:
  author: objectstack-ai
  version: "19.0.0-next.3"
  domain: api
  tags: rest, endpoint, auth, realtime, server
---

# API Design — ObjectStack API Protocol

A custom endpoint is **metadata** (`defineStack({ apis })`), never a route an app mounts.

## First checks

1. **Version.** Where the installed `@objectstack/spec` version differs from this skill's
   `compatibility` line, the installed contract is right. Declared endpoints are live from
   protocol 17: an older `apis:` block turns from inert text into an execution entry point
   (the protocol upgrade guide's `declarative-apis-endpoints-live` entry).
2. **Read what exists**: the stack's `apis` and `manifest.namespace`, the object's
   `apiMethods`. Prefer a generated route.
3. **Read the contract** ([references/_index.md](./references/_index.md)); an endpoint is
   `node_modules/@objectstack/spec/src/api/endpoint.zod.ts`. Never recall a key or a code.
4. **Verify**: `os validate` or `os build`. A declaration this runtime cannot serve is
   rejected one publish gate at a time: read the rejection, it carries the fix.

## Generated routes

Served with nothing authored (`data`: an object with `apiEnabled: true`, the default):

```
GET|POST /api/v1/data/{object}             # list | create
GET|PATCH|DELETE /api/v1/data/{object}/:id # get | update | delete (→ recycle bin)
POST /api/v1/data/{object}/query           # QueryAST body, aggregation
POST /api/v1/data/{object}/batch           # per-object batch
POST /api/v1/batch                         # cross-object atomic batch
POST /api/v1/data/{object}/import, GET …/export
GET /api/v1/meta/:type[/:name]             # metadata read (object, view, flow, …)
```

There is no `/bulk` route and no `GET …/aggregate`.

- **`GET /api/v1/meta/:type` reads a closed query set** (`package`, `preview`, `object`,
  `include`, `id`, `names`, `locale`) and refuses any other key with `400 VALIDATION_ERROR`.
  `?names=a,b,c` (one comma-separated value) narrows the list to the named items the caller
  may see: an unknown name is absent, an empty value is refused `400`.
- **An import** takes `mapping` as `{ Column: field }` or as `FieldMappingEntry[]`
  (`api/export.zod.ts`). Only an entry, `{ sourceField, targetField, applyOn }`, carries
  `applyOn` (default `'always'`): `'create'` writes the column only when the row is
  created, so a re-run `upsert` keeps a value an admin set since.

## API Methods (Operations)

`apiMethods` whitelists the six authorable primitives (`ApiMethod`): `get`, `list`,
`create`, `update`, `delete`, `bulk` (the `/batch` route); unset is all, `[]` none. Every
other operation derives and is never declared (a declared one is stripped at parse, with a
warning): `aggregate`, `export` and, where `searchable`, `search` (the global
`GET /api/v1/search`) from `list`; `import` from `create` ∨ `update`; `history` from `get`
∧ `trackHistory`; `restore` and `purge` (trap 3) from `delete`; `upsert` from `create` ∧
`update`, with no route: query by the external ID, then create or update through `/batch`.

## A declared endpoint

`type` is `object_operation` or `flow`, the pipelines of `/api/v1/data/{object}` and
`POST /api/v1/automation/{name}/trigger`; `script` and `proxy` are rejected at publish.

<!-- os:check -->
```typescript
import type { ApiEndpoint } from '@objectstack/spec/api';

// `manifest: { namespace: 'acme', … }` is required, never derived from `id`.
export const leadFeed: ApiEndpoint = {
  name: 'acme_lead_feed',
  path: '/api/v1/apps/acme/leads',      // /api/v1/apps/<namespace>/<subpath>
  method: 'GET',
  type: 'object_operation',
  objectParams: { object: 'acme_lead', operation: 'find' },
  cacheTtlSeconds: 30,                   // GET-only
};
```

`inputMapping` / `outputMapping` only move and rename fields by dot path; `transform` is
rejected: compute the value in a flow or a formula field.

## Traps

1. **`authRequired: false` needs an ARMED budget.** Omitting the key is safe (default
   `true`); an explicit `false` opens an anonymous execution entry point and pairs with
   `rateLimit: { enabled: true, windowMs: 60_000, maxRequests: 100 }`. The gate reads
   `rateLimit.enabled === true`, not the key's presence: `enabled` defaults to `false`, so
   `windowMs` / `maxRequests` alone meter nothing. Endpoint budgets are metered apart from
   `server.security.rateLimit`.
2. **An app never mounts on `http.server`**, the platform plugins' own primitive: a
   code-mounted route gets no caller identity, auth gate or rate limit. Handler code runs in
   a flow: a `type: 'flow'` endpoint names it in `target`; its `script` node names a stack
   function (`defineStack({ functions })`; which one runs:
   [objectstack-automation](../objectstack-automation/SKILL.md)), or its `connector_action`
   node calls a declared connector. An inbound webhook is a `type: 'api'` flow: it verifies
   ObjectStack's own `x-objectstack-signature`, or a vendor's HMAC-SHA256 header its start
   node declares as `config.signature` (DocuSign Connect, Stripe-style), enqueues, and
   answers `202`. No app surface exists for a callback signed in a form `config.signature`
   cannot declare, a streaming response or a protocol the platform does not speak: say so,
   never invent one.
3. **`DELETE` is not final.** A by-id delete keeps a business object's rows in the recycle
   bin (`sys_recycle_bin`, 30 days by default; not `multi: true` deletes or platform rows)
   and answers `recycleBinEntryId`. `POST /api/v1/data/{object}/recycle-bin/:entryId/restore`
   restores it (`allowRestoreOwnDeleted` for your own deletes, `manageRecycleBin` for
   others'); listing, purging and emptying the bin need `manageRecycleBin`. No soft-delete.
4. **A `PATCH` with no version token skips the concurrency check.** Send `If-Match`, or
   `expectedVersion` in the JSON body (the body wins; the token is typically the
   `updated_at` the client read). A mismatch answers `409 CONCURRENT_UPDATE`.
5. **A public form answers `404 FORM_NOT_FOUND` unless its `sharing` declares all three**:
   `enabled: true` (default `false`), `allowAnonymous: true` and a `publicLink` slug. Then
   `GET /api/v1/forms/:slug` and `POST /api/v1/forms/:slug/submit` bypass auth; the
   declaration grants only the create and read-back of its row. Fields outside
   `sections[].fields[]` are stripped; write a `beforeInsert` hook that stamps safe defaults
   and deletes privileged keys (`owner`, …). On a walled posture a form on an
   organization-walled object is withheld too, and save and publish only warn
   (`public-form-intake-unavailable`): declare `tenancy: { enabled: false }` where the rows
   belong to no organization.
6. **`userMessage` is the sentence for a person**: render it as received and keep no
   per-code translation table. It is in the REQUEST's locale (platform text:
   `Accept-Language`, or `?locale` on the REST door, else the workspace default, else `en`).
   On a batch publish's `probes.issues[]` (`POST /api/v1/packages/:id/publish-drafts`;
   `RuntimeBuildIssueSchema`, `api/protocol.zod.ts`; `Accept-Language` alone) `message` /
   `fix` are developer English: show `userMessage`, never `message`, and with none your own
   generic sentence. A flow door's `400 FLOW_FAILED`: `userMessage`, then
   `details.innerRefusal` (`api/automation-api.zod.ts`), then `message`.

## Where to go

| Need | Open |
|:-|:-|
| An endpoint key, a publish gate, a mapping refusal | `api/endpoint.zod.ts`; https://objectstack.ai/docs/api/declarative-endpoints |
| A generated route's request and answer; discovery | https://objectstack.ai/docs/protocol/kernel/http-protocol |
| An error code or envelope; a new `error.code` (one in no ledger fails CI) | `api/errors.zod.ts`, `api/dispatcher.zod.ts`, `api/error-code-ledger.zod.ts`; https://objectstack.ai/docs/api/error-catalog |
| Auth (an endpoint has no nested `auth` block: `authRequired`) | `api/auth.zod.ts`: `AuthProvider` (`local`, `google`, `github`, `microsoft`, `ldap`, `saml`), `LoginRequestSchema` |
| A public form | https://objectstack.ai/docs/ui/forms |
| Objects, permissions; filters; kernel services, drivers | **objectstack-data**; **objectstack-query**; **objectstack-platform** |
