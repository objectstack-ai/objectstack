# Book schema — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Package Documentation Navigation — the `book` element (ADR-0046 §6).

A `book` is the **spine** of a table of contents: an ordered set of groups
(sections) plus identity and access. It deliberately does NOT store its
members. Membership — which doc sits in which group — is **derived** from a
rule on each group (`include` glob/tag) plus an optional per-doc
`order`/`group`, never held in a central array.

Why a spine and not a container (ADR-0046 §6.2.1): storing the whole tree in
one array conflates low-cardinality group definitions (curated by a human,
rarely changed) with high-cardinality membership (churned by the AI on every
new doc). A central array forces a read-modify-write on every doc the AI
adds — stale/concurrent edits silently drop or reorder siblings — and breaks
overlay (RFC 7396 replaces arrays atomically, shadowing docs a later package
version adds). A derived spine removes the write entirely: the AI creates a
doc named to match a rule and it files itself (create-and-forget), and the
only per-doc storage is the scalar `doc.order`, which merges cleanly.

> **Source:** `packages/spec/src/system/book.zod.ts`

## TypeScript Usage

```typescript
import { BookSchema, BookAudienceSchema, BookGroupSchema, BookIncludeSchema, BookNodeSchema, ResolvedBookSchema, ResolvedEntrySchema, ResolvedGroupSchema } from '@objectstack/spec/system';
import type { Book, BookAudience, BookGroup, BookInclude, BookNode, ResolvedBook, ResolvedEntry, ResolvedGroup } from '@objectstack/spec/system';

// Validate data
const result = BookSchema.parse(data);
```

---

## Book

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Book name (namespace prefix recommended, like every metadata name) |
| **label** | `string` | optional | Display title — translated by `books.<book>.label` in the translation bundle |
| **description** | `string` | optional |  |
| **slug** | `string` | optional | Portal URL segment; defaults to name sans prefix |
| **icon** | `string` | optional |  |
| **order** | `number` | optional | Orders books within the portal |
| **audience** | `'org' \| 'public' \| { permissionSet: string } \| { systemPermission: string }` | optional | Access audience; defaults to 'org' (inherits package grant) |
| **groups** | `{ key: string; label: string; order?: number; include?: string \| object; … }[]` | ✅ | The spine: ordered sections. Two levels total. |
| **_lock** | `Enum<'none' \| 'no-overlay' \| 'no-delete' \| 'full'>` | optional | Item-level lock — controls overlay & delete (ADR-0010). |
| **_lockReason** | `string` | optional | Human-readable reason shown when a write is refused by _lock. |
| **_lockSource** | `Enum<'artifact' \| 'package' \| 'env-forced'>` | optional | Layer that set _lock (artifact \| package \| env-forced). |
| **_provenance** | `Enum<'package' \| 'org' \| 'env-forced' \| 'platform'>` | optional | Origin of the item (package \| org \| env-forced \| platform). |
| **_packageId** | `string` | optional | Owning package machine id. |
| **_packageVersion** | `string` | optional | Owning package version. |
| **_lockDocsUrl** | `string` | optional | Optional documentation link surfaced next to _lockReason. |
| **overrides** | `{ package: string; basedOn: string }` | optional | Override declaration (ADR-0146 D2): `{ package, basedOn }` — this item of "`<base>`.custom" replaces the base package's same-named item whole. `basedOn` is recorded and never gates; a base's upgrade plan reads it only as advice. |

### Nested Shape: `Book.audience[option 3]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **permissionSet** | `string` | ✅ |  |
| **systemPermission** | `never` | optional | Not accepted beside `permissionSet`: an audience names one gate |

### Nested Shape: `Book.groups[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **key** | `string` | ✅ | Stable group key (used by overrides, deep links, explicit `doc.group`) |
| **label** | `string` | ✅ | Section title — first-class, i18n-homed: translated by `books.<book>.groups.<key>.label` in the translation bundle |
| **translations** | `never` | optional | [REMOVED] Inline `translations` on a book (and on a book group) was removed in @objectstack/spec 17.0.0 (ADR-0049) — no resolver ever read it, so a localized book shipped its authoring-locale strings to every reader. Delete the key and move each locale's strings into the translation bundle: `books.<book>.label` / `.description` and `books.<book>.groups.<group_key>.label` (`os i18n extract` seeds them). The book list, the book tree and the docs sidebar resolve those per reader locale. A doc's own title and body still localize through `doc.translations`. This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade. |
| **order** | `number` | optional | Order of THIS group within the book |
| **include** | `string \| { tag: string }` | optional | Rule that derives membership (glob or tag) |
| **package** | `string` | optional | Scope the rule to a package id (default: the book package; cross-package via ADR-0048). Scoping places docs in the tree and never decides who reads them: a doc's readers are decided by its governing books, the books of its own package and the environment's own. In a 'public' book a rule reaches only the docs owned as the book is owned, whatever this names; pinning another package's doc by its exact name in `pages` lists it without publishing it. To publish such a doc, claim it from a 'public' book of its own package, move it into a package (Studio's package menu) and publish it from that package's book, or declare an override of its package's book (ADR-0046 §6.7) |
| **pages** | `(string \| { doc?: string; href?: string; label?: string; badge?: string; … })[]` | optional | OPTIONAL explicit override — hand-pin a curated order; wins over `include` |

### Nested Shape: `Book.overrides`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **package** | `string` | ✅ | The base package id whose same-named item this item replaces whole (e.g. "com.acme.crm"). Only an item of the base's paired "`<base>`.custom" package declares an override. |
| **basedOn** | `string` | ✅ | Recorded, never a gate: the base package's `manifest.version` this override was taken from (e.g. "3.2.0"), not a history version of the item. Nothing is refused, merged or rebased on it; it tells a person re-basing the override where it started. One reader, as advice: a base's upgrade plan lists an override whose `basedOn` is not the installed base version as stale, beside each override whose base item the upgrade changes (ADR-0146 D2, as amended). |


---

## BookAudience

### Union Options

This schema accepts one of the following structures:

#### Option 1

Type: `'org'`

---

#### Option 2

Type: `'public'`

---

#### Option 3

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **permissionSet** | `string` | ✅ |  |
| **systemPermission** | `never` | optional | Not accepted beside `permissionSet`: an audience names one gate |

---

#### Option 4

Readers holding this capability through any permission set, e.g. `{ systemPermission: 'setup.access' }`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **systemPermission** | `string` | ✅ |  |

---


---

## BookGroup

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **key** | `string` | ✅ | Stable group key (used by overrides, deep links, explicit `doc.group`) |
| **label** | `string` | ✅ | Section title — first-class, i18n-homed: translated by `books.<book>.groups.<key>.label` in the translation bundle |
| **translations** | `never` | optional | [REMOVED] Inline `translations` on a book (and on a book group) was removed in @objectstack/spec 17.0.0 (ADR-0049) — no resolver ever read it, so a localized book shipped its authoring-locale strings to every reader. Delete the key and move each locale's strings into the translation bundle: `books.<book>.label` / `.description` and `books.<book>.groups.<group_key>.label` (`os i18n extract` seeds them). The book list, the book tree and the docs sidebar resolve those per reader locale. A doc's own title and body still localize through `doc.translations`. This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade. |
| **order** | `number` | optional | Order of THIS group within the book |
| **include** | `string \| { tag: string }` | optional | Rule that derives membership (glob or tag) |
| **package** | `string` | optional | Scope the rule to a package id (default: the book package; cross-package via ADR-0048). Scoping places docs in the tree and never decides who reads them: a doc's readers are decided by its governing books, the books of its own package and the environment's own. In a 'public' book a rule reaches only the docs owned as the book is owned, whatever this names; pinning another package's doc by its exact name in `pages` lists it without publishing it. To publish such a doc, claim it from a 'public' book of its own package, move it into a package (Studio's package menu) and publish it from that package's book, or declare an override of its package's book (ADR-0046 §6.7) |
| **pages** | `(string \| { doc?: string; href?: string; label?: string; badge?: string; … })[]` | optional | OPTIONAL explicit override — hand-pin a curated order; wins over `include` |

### Nested Shape: `BookGroup.pages[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **doc** | `string` | optional | Doc name to reference |
| **href** | `string` | optional | External link (use instead of `doc`) |
| **label** | `string` | optional | Optional label override; title authority stays in the doc |
| **badge** | `string` | optional | e.g. "beta" \| "new" |
| **icon** | `string` | optional |  |


---

## BookInclude

### Union Options

This schema accepts one of the following structures:

#### Option 1

Glob over doc names, e.g. "crm_guide_*". `*` is the only wildcard; a `?` is refused

Type: `string`

---

#### Option 2

Match by doc tag (§5 vocabulary)

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **tag** | `string` | ✅ |  |

---


---

## BookNode

### Union Options

This schema accepts one of the following structures:

#### Option 1

Type: `string`

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **doc** | `string` | optional | Doc name to reference |
| **href** | `string` | optional | External link (use instead of `doc`) |
| **label** | `string` | optional | Optional label override; title authority stays in the doc |
| **badge** | `string` | optional | e.g. "beta" \| "new" |
| **icon** | `string` | optional |  |

---


---

## ResolvedBook

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | The book's machine name. |
| **label** | `string` | optional | The book's display label, when it declares one. |
| **groups** | `{ key: string; label: string; entries: object[] }[]` | ✅ | The resolved groups, in render order. |

### Nested Shape: `ResolvedBook.groups[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **key** | `string` | ✅ | The group's key (from the spine, or `uncategorized`). |
| **label** | `string` | ✅ | The group's display label. |
| **entries** | `{ doc?: string; href?: string; label?: string; description?: string; … }[]` | ✅ | The group's resolved entries, in render order. |


---

## ResolvedEntry

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **doc** | `string` | optional | Doc name, or undefined for an external link / separator. |
| **href** | `string` | optional | External link target, when the entry is a link. |
| **label** | `string` | optional | Display label, when one resolved. |
| **description** | `string` | optional | Doc description, when one resolved. |
| **badge** | `string` | optional | Badge text (e.g. "beta"), when declared. |
| **icon** | `string` | optional | Icon name, when declared. |
| **separator** | `boolean` | optional | True for a `---` separator node. |


---

## ResolvedGroup

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **key** | `string` | ✅ | The group's key (from the spine, or `uncategorized`). |
| **label** | `string` | ✅ | The group's display label. |
| **entries** | `{ doc?: string; href?: string; label?: string; description?: string; … }[]` | ✅ | The group's resolved entries, in render order. |

### Nested Shape: `ResolvedGroup.entries[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **doc** | `string` | optional | Doc name, or undefined for an external link / separator. |
| **href** | `string` | optional | External link target, when the entry is a link. |
| **label** | `string` | optional | Display label, when one resolved. |
| **description** | `string` | optional | Doc description, when one resolved. |
| **badge** | `string` | optional | Badge text (e.g. "beta"), when declared. |
| **icon** | `string` | optional | Icon name, when declared. |
| **separator** | `boolean` | optional | True for a `---` separator node. |


---

