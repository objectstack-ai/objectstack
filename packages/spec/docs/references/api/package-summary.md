# Package Summary — API Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## `GET /api/v1/packages/summary` — the package list, slim (#42129)

The full list (`GET /api/v1/packages`) carries every installed package's
whole manifest: 605 KB on a hosted tenant, over 4 MB on one with a large
app. The console's app → Studio entries, the Studio surface, its lists and
item pages, and the Setup pages that name a package read seven members of
each row: the package id, its name, scope, namespace and version, the
server's `writable` verdict, and the types a package that restricts them
takes (`admittedTypes`). This read answers exactly those, so a page that
needs no manifest whole downloads a few KB.

## The rows

Each row is the full list's row PROJECTED: the same nesting (`manifest`
beside the door's computed `writable` and `admittedTypes`), with only the
members above kept.
A reader of the full list reads a summary row with the same code, and the
full list stays the one place every other member is read. Every package
the full list carries is here, the kernel packages (scope `system` /
`cloud`) included: whether an id is installed is the reader's question too.

## The validator

The answer carries `Cache-Control: private, no-cache` and a weak `ETag`
that is the hash of the answer being sent (`representationEtag`,
`@objectstack/types`), and a request whose `If-None-Match` names it is
answered `304` with no body. Because the hash is of the answer the server
would send now, any change to these members — a package installed, removed
or switching writability, by a client or by a server-side producer such as
an agent — changes it. ⛔ Never a registry counter as the validator
(ADR-0156 D2: the counters do not go on the wire).

## The door

The read gate is the full list's: `studio.access` or `setup.access`, or a
system context, asked before anything is read, so a refused caller is
answered `403` with or without a validator. The query set is CLOSED and
empty: a query parameter is refused `400 VALIDATION_ERROR`, naming it. No
request schema is declared, because the door reads no path id, no body and
no parameter. `summary` can never be a package id (one has at least two
dot-separated segments), so the path never shadows `GET /packages/:id`.

Enveloped like its lifecycle siblings: the dispatcher answers
`{ success, data }`, and `ListPackageSummariesResponseSchema`
declares the `data`. Strict at every level: a member the door starts
serving is a change to this declaration first.

> **Source:** `packages/spec/src/api/package-summary.zod.ts`

## TypeScript Usage

```typescript
import { ListPackageSummariesResponseSchema, PackageSummarySchema, PackageSummaryManifestSchema } from '@objectstack/spec/api';
import type { ListPackageSummariesResponse, PackageSummary, PackageSummaryManifest } from '@objectstack/spec/api';

// Validate data
const result = ListPackageSummariesResponseSchema.parse(data);
```

---

## ListPackageSummariesResponse

Answer of `GET /api/v1/packages/summary`: the installed-package list slimmed to what a page that needs no whole manifest reads. Served with `Cache-Control: private, no-cache` and a weak `ETag` hashed from this answer; a matching `If-None-Match` is answered `304` with no body.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **packages** | `{ manifest: object; writable: boolean; admittedTypes?: Enum<'object' \| 'object_extension' \| 'field' \| 'hook' \| 'seed' \| 'mapping' \| …>[] }[]` | ✅ | Every installed package the full list `GET /api/v1/packages` carries, in its order, each projected onto its id, name, scope, namespace and version, the writable verdict, and the types it takes where it restricts them. Kernel packages included. |

### Nested Shape: `ListPackageSummariesResponse.packages[number]`

One installed package, projected onto the members the summary read keeps.

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **manifest** | `{ id: string; name?: string; scope?: string; namespace?: string; … }` | ✅ | The manifest members of one package the summary read keeps. |
| **writable** | `boolean` | ✅ | The server's writability verdict for the package: the value the full list serves on the same row, from the predicate the write doors enforce. |
| **admittedTypes** | `Enum<'object' \| 'object_extension' \| 'field' \| 'hook' \| 'seed' \| 'mapping' \| …>[]` | optional | The metadata types this package takes, the value the full list serves on the same row: present only on a package that restricts them (the organization customization package). Absent, the package restricts no type. |


---

## PackageSummary

One installed package, projected onto the members the summary read keeps.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **manifest** | `{ id: string; name?: string; scope?: string; namespace?: string; … }` | ✅ | The manifest members of one package the summary read keeps. |
| **writable** | `boolean` | ✅ | The server's writability verdict for the package: the value the full list serves on the same row, from the predicate the write doors enforce. |
| **admittedTypes** | `Enum<'object' \| 'object_extension' \| 'field' \| 'hook' \| 'seed' \| 'mapping' \| 'picklist' \| 'picklist_extension' \| 'view' \| 'form' \| 'page' \| 'dashboard' \| 'app' \| 'action' \| 'report' \| 'dataset' \| 'flow' \| 'job' \| 'datasource' \| 'external_catalog' \| 'translation' \| 'api' \| 'email_template' \| 'doc' \| 'book' \| 'permission' \| 'position' \| 'position_extension' \| 'permission_extension' \| 'capability' \| 'sharing_rule' \| 'queue' \| 'assignment_rule' \| 'agent' \| 'tool' \| 'skill' \| 'ai_context' \| 'knowledge_source'>[]` | optional | The metadata types this package takes, the value the full list serves on the same row: present only on a package that restricts them (the organization customization package). Absent, the package restricts no type. |

### Nested Shape: `PackageSummary.manifest`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The package id (reverse-domain, e.g. `com.acme.crm`). |
| **name** | `string` | optional | The package's declared human name, as its manifest carries it. Absent when the manifest declares none (a reader shows the id). |
| **scope** | `string` | optional | The manifest's `scope`, as stored. `system` and `cloud` mark a kernel package. Absent on a row stored without one. |
| **namespace** | `string` | optional | The manifest's declared object-name namespace. Absent when the manifest declares none (a reader derives it from the id, as the kernel does). |
| **version** | `string` | optional | The version the package's manifest declares, as stored: what a customization of a read-only package records as the version it was made on. Absent when the manifest carries none. |


---

## PackageSummaryManifest

The manifest members of one package the summary read keeps.

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **id** | `string` | ✅ | The package id (reverse-domain, e.g. `com.acme.crm`). |
| **name** | `string` | optional | The package's declared human name, as its manifest carries it. Absent when the manifest declares none (a reader shows the id). |
| **scope** | `string` | optional | The manifest's `scope`, as stored. `system` and `cloud` mark a kernel package. Absent on a row stored without one. |
| **namespace** | `string` | optional | The manifest's declared object-name namespace. Absent when the manifest declares none (a reader derives it from the id, as the kernel does). |
| **version** | `string` | optional | The version the package's manifest declares, as stored: what a customization of a read-only package records as the version it was made on. Absent when the manifest carries none. |


---

