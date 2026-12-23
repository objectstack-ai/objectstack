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
  version: "19.0.0"
  domain: api
  tags: rest, endpoint, auth, realtime, server
---

# API Design — ObjectStack API Protocol

## First checks

1. **Version.** Where the installed `@objectstack/spec` differs from this skill's
   `compatibility` line, the installed contract is right.
2. **Read what exists**: the stack's `apis` and `manifest.namespace`, the object's
   `apiMethods`. Prefer a generated route.
3. **Read the contract** ([references/_index.md](./references/_index.md)); an endpoint is
   `node_modules/@objectstack/spec/src/api/endpoint.zod.ts`. Never recall a key or a code.
4. **Verify**: `os validate` or `os build`. A declaration this runtime cannot serve is
   rejected one gate at a time; each rejection carries the fix.

## Generated routes

Served with nothing authored (`data`: an object with `apiEnabled: true`, the default):

```
GET|POST /api/v1/data/{object}             # list | create
GET|PATCH|DELETE /api/v1/data/{object}/:id # get | update | delete
POST /api/v1/data/{object}/query           # QueryAST body, aggregation
POST /api/v1/data/{object}/batch           # per-object batch
POST /api/v1/batch                         # cross-object atomic batch
POST /api/v1/data/{object}/import, GET …/export
GET /api/v1/meta/:type[/:name]             # metadata read (object, view, flow, …)
```

No `/bulk` route, no `GET …/aggregate`.

- **`GET /api/v1/meta/:type` reads a closed query set** (`package`, `preview`, `object`,
  `include`, `id`, `names`, `locale`) and refuses any other key with `400 VALIDATION_ERROR`.
  `?names=a,b,c` narrows the list to the named items the caller may see: an unknown name is
  absent, an empty value is refused `400`.
- **An import** takes `mapping` as `{ Column: field }` or as `FieldMappingEntry[]`
  (`api/export.zod.ts`). Only an entry, `{ sourceField, targetField, applyOn }`, takes
  `applyOn: 'create'` (default `'always'`): the column is written only on create, so a
  re-run `upsert` keeps a value an admin set since.

## API Methods (Operations)

`apiMethods` whitelists the six authorable primitives (`ApiMethod`): `get`, `list`,
`create`, `update`, `delete`, `bulk` (the `/batch` route); unset is all, `[]` none. Every
other operation derives, never declared (stripped at parse, with a warning): `aggregate`,
`export` and, where `searchable`, `search` (the global `GET /api/v1/search`) from `list`;
`import` from `create` ∨ `update`; `history` from `get` ∧ `trackHistory`; `restore` and
`purge` (trap 3) from `delete`; `upsert` from `create` ∧ `update`, with no route: `/batch`
`upsert`, keyed by `matchFields` (e.g. `['erp_ref']`).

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

1. **`authRequired: false` (default `true`) needs an ARMED budget**: it opens an anonymous
   entry point. Add `rateLimit: { enabled: true, windowMs: 60_000, maxRequests: 100 }`:
   `enabled` defaults to `false`: `windowMs` / `maxRequests` alone meter nothing.
   `server.security.rateLimit` is metered apart.
2. **An app never mounts on `http.server`**: a code-mounted route gets no caller identity,
   auth gate or rate limit. Handler code runs in a flow: a `type: 'flow'` endpoint's `target`
   names it; its `script` node names a stack function (`defineStack({ functions })`;
   which one runs: [objectstack-automation](../objectstack-automation/SKILL.md)), or its
   `connector_action` node calls a declared connector. An inbound webhook is a `type: 'api'`
   flow: it verifies `x-objectstack-signature`, or a vendor HMAC-SHA256 header its start
   node's `config.signature` declares (Stripe: `signs: 'timestamp.body'`, not `'body'`; forms:
   that skill's recipes), enqueues and answers `202`. A signature it cannot declare,
   streaming and any other protocol have no app surface: say so, never invent one.
3. **`DELETE` is not final.** A by-id delete keeps a business object's rows in the recycle
   bin (`sys_recycle_bin`, 30 days by default; not `multi: true` deletes or platform rows)
   and answers `recycleBinEntryId`.
   `POST /api/v1/data/{object}/recycle-bin/:entryId/restore` restores it:
   `allowRestoreOwnDeleted` for your own deletes, `manageRecycleBin` for others' and to
   list, purge or empty the bin. No soft-delete.
4. **An update with no version token skips the concurrency check.** Send `expectedVersion`,
   the `updated_at` you read. `PATCH`: in the body (it wins) or `If-Match`; a mismatch is
   `409 CONCURRENT_UPDATE`. `POST /api/v1/batch`: on an `update` or `delete` (`400` on a
   `create`); the `409` rolls all back and adds `failedOperation: { index, object }`.
   Per-object `/batch` and `/updateMany`: on each row (`upsert` too); a stale row is not
   written, yet the status is a success, `207`: read `results[].errors[0]`. A `create` row
   ignores it; empty or `null` is `400`. Bulk routes read no `If-Match`, `/deleteMany` no
   token.
5. **A public form answers `404 FORM_NOT_FOUND` unless its `sharing` declares all three**:
   `enabled: true`, `allowAnonymous: true` and a `publicLink` slug. Then
   `GET /api/v1/forms/:slug` and `POST …/:slug/submit` bypass auth, for the create and
   read-back of that row only. Fields outside `sections[].fields[]` are stripped; write a
   `beforeInsert` hook that stamps safe defaults and deletes privileged keys (`owner`, …).
   On a walled posture a form on an organization-walled object is withheld too; save and
   publish only warn (`public-form-intake-unavailable`): declare
   `tenancy: { enabled: false }` where the rows belong to no organization.
6. **`userMessage` is the sentence for a person**: render it as received, with no per-code
   translation table. It is in the REQUEST's locale (platform text: `Accept-Language`, or
   `?locale` on the REST door, else the workspace default, else `en`). On a batch publish's
   `probes.issues[]` (`POST /api/v1/packages/:id/publish-drafts`; `RuntimeBuildIssueSchema`,
   `api/protocol.zod.ts`; `Accept-Language` alone) `message` / `fix` are developer English,
   never shown: with no `userMessage`, your own generic sentence. A flow door's
   `400 FLOW_FAILED`: `userMessage`, then `details.innerRefusal`
   (`api/automation-api.zod.ts`), then `message`.
7. **Sign-in is the deployment's**: an endpoint has `authRequired`, no `auth` block.
   `api/auth.zod.ts`: `AuthProvider`, `LoginRequestSchema`. `os serve` reads
   `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` and `GITHUB_CLIENT_ID` +
   `GITHUB_CLIENT_SECRET`; a stack's own `AuthPlugin` (`@objectstack/plugin-auth`) takes
   `socialProviders`: `{ google: { clientId, clientSecret }, github: { clientId, clientSecret } }`,
   read from `process.env`, never literal. Password login stays on. The callback address to
   register; new accounts refused by default: https://objectstack.ai/docs/permissions/authentication

## Where to go

| Need | Open |
|:-|:-|
| An endpoint key, a publish gate, a mapping refusal | https://objectstack.ai/docs/api/declarative-endpoints |
| A generated route's request and answer; discovery | https://objectstack.ai/docs/protocol/kernel/http-protocol |
| An error code or envelope; a new `error.code` (one in no ledger fails CI) | `api/errors.zod.ts`, `api/dispatcher.zod.ts`, `api/error-code-ledger.zod.ts`; https://objectstack.ai/docs/api/error-catalog |
| A public form | https://objectstack.ai/docs/ui/forms |
| Permissions; kernel services, drivers | **objectstack-data**; **objectstack-platform** |
