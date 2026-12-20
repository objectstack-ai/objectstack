# ADR-0156: A compiled metadata answer is cached only when every source it reads counts its own changes, and a bound covers what this process cannot see

**Status**: Accepted (2026-11-16) — maintainer ruling on [#34206](https://github.com/objectstack-ai/objectstack/issues/34206), comment 6920925378, verbatim 「B 只缓存所有人共用的部分」: build an environment metadata change signal and a cache of the compiled results that do not depend on the caller; the per-caller gate, field mask, translation and ETag stay computed on every request. The ruling ordered this record first, as its own pull request, landing on the maintainer's approval (Tier H, Prime Directive #14). **This record declares; it implements nothing.** The cache it governs is the third change on the card and is built after this record lands.
**Amended 2026-12-20 — D3 allows a per-caller memo of the validator last issued, holding no body; the ban on a per-caller answer stands**: the maintainer ruled on [#42127](https://github.com/objectstack-ai/objectstack/issues/42127) on 2026-12-19 (decision-card answer, 12:56Z, verbatim 「指纹不变,只记上次结果」, ruling record [comment 7867418931](https://github.com/objectstack-ai/objectstack/issues/42127#issuecomment-7867418931)) that the published validator stays a hash of the served body, and that a door may remember, in process and per caller, the validator it last issued and the change stamp that answer was built under, so that an unchanged answer is confirmed without being built again. After that ruling's premise was measured, the maintainer ruled on 2026-12-20 (decision-card answer, 01:04Z, verbatim 「照做,大应用为尺并补测」, ruling record [comment 7877948308](https://github.com/objectstack-ai/objectstack/issues/42127#issuecomment-7877948308)) that the work proceeds, judged on a bundle of staging size. D3 gains the memo and its bounds, D7 its pins, Context the readings, Consequences the order of the changes and the yardstick, and Alternatives the options the ruling did not take. ⛔ No other decision here moves: D1, D2, D4, D5, D6 and D8 read as accepted on 2026-11-16, no counter goes on the wire, and no body is stored per caller. **This amendment declares; it implements nothing**, and it lands on the maintainer's approval (Tier H, Prime Directive #14).
- **Date**: 2026-11-16
- **Card**: [#34206](https://github.com/objectstack-ai/objectstack/issues/34206) (the app bundle recompiles on every request, a 304 included). Blocks cloud#4563 acceptance 1, which is judged on its staging reading.
- **Builds on**: [ADR-0127](./0127-authorization-cache-invalidation-contract-and-ttl-bound.md) (no cached answer without an observed write seam AND a time bound; D2 the seam is never a call-site list; D6 a metadata leg may ship enabled and `0` is a real path; D9 pins assert `cached ≡ uncached` plus zero reads). This record is ADR-0127's rule applied to the metadata leg it anticipated, for answers that read more than one source.
- **Rewrites**: the conditional position in `packages/metadata-protocol/src/meta-overlay-cache.ts`, section "Why only the row set is cached, and never the merged answer". That text stays true of that module; what it no longer is, is a ban on caching a merged answer anywhere.
- **Supersedes**: nothing.

---

## Context

### What a bundle request costs, and why a 304 costs the same

`GET /api/v1/meta/app/{id}/bundle` compiles the app's navigation, objects, views, pages and dashboards from scratch on every request. Its `ETag` is a hash of the freshly compiled body, so a revalidation that answers 304 has already paid for the compile; it saves the bytes, not the work. The card measured a Setup bundle at 276–313 ms of `meta` per call on HotCRM 6.4.0 (45% of a Setup page's server CPU) and `meta=911` on the first call after the metadata row cache lapses; the earlier report (6919782135) measured 198–238 ms on showcase, about 55% of it item reads.

The Console asks for a bundle once per app entry or page reload, so a customer's two requests for the same bundle are usually tens of seconds to hours apart. The row cache's bound is 30 s and does not slide (`expiresAt: now + ttlMs`), so the path a customer usually meets is the expired one, not the warm repeat.

### Why no compiled answer is cached today

`meta-overlay-cache.ts` caches the raw `sys_metadata` row set and nothing downstream of it. Its stated reason is conditional, and it was a measurement: the merged answer reads four mutable sources and the write epoch observes one of them.

| source | change counter today |
|:--|:--|
| `sys_metadata` rows | yes: the overlay cache generation, bumped at the engine middleware seam after every write to the table |
| SchemaRegistry objects | yes: `objectRevision`, bumped at every site that drops the merged-object cache |
| SchemaRegistry items (apps, views, pages, dashboards), nav contributions, package enablement | no |
| MetadataService loader items | no |
| artifact protection (`lookupArtifactItem`) | no |

The app bundle reads further sources with no counter either: translation bundles, the flow-registration and action-activation readers, and the kernel service table. A cache keyed on what exists today would serve answers whose inputs it cannot see change. That is the whole of the old position, and it is still correct for any cache that cannot see its sources.

### What the old position did not say

It never said a merged answer is uncacheable in principle. The accepted design of #11633 (leg D) listed "cache the merged post-hydration result" as one of its two ways out of the hydration trap, and the module took a third. What was missing is a counter at each source, and that is buildable.

### What a 304 still cost after the cache landed (added 2026-12-20)

The caller-independent cache this record governs landed ([#34494](https://github.com/objectstack-ai/objectstack/pull/34494)). The per-caller half stayed computed on every request, as D3 ordered, so a revalidation still gated, masked, translated, serialized and hashed the whole answer before it could compare two validators. Read on staging on 2026-12-19 ([#42127](https://github.com/objectstack-ai/objectstack/issues/42127)): a bundle `304` took 239–287 ms of server time alone, for a 706,582 B body, and 1.5–2.2 s inside the twelve reads a console reload sends together.

A profile of that `304` on `main` at `0ad8a6b1` (one local server in development mode, SQLite, one platform-admin caller, medians of 100 runs; report [comment 7869610893](https://github.com/objectstack-ai/objectstack/issues/42127#issuecomment-7869610893)) split it by step. On an 849,514 B bundle it took 81.72 ms alone, and resolving the caller was 8.30 ms of that: 10.2 %. On a 47,599 B bundle it took 27.57 ms, and resolving the caller was 7.79 ms: 28.3 %. Resolving the caller costs the same whatever the size of the app, and nothing in this record removes it. A `304` that builds nothing would therefore still pay that step and the transport around it. In a second run of the same profile, the total less the handler's own time was 8.00 ms on the large bundle (10.0 % of its `304`) and 10.17 ms on the small one (31.3 %). Inside the twelve-read wave the build kept the duration it has alone; the time added there was caller resolution, queued with the other reads' on one event loop.

## Decision

### D1 — The rule

**A compiled metadata answer, a value derived from more than one metadata source, may be cached only when (a) every source it reads exposes a change counter that moves on every change to it, and (b) a time bound covers the changes this process cannot observe. Both, always.**

(a) is ADR-0127's observed seam, one per source. (b) is its TTL: another node's write, a write that bypasses the engine, a deployment that edits a file under a running process. Neither alone is a design, for ADR-0127's reasons.

### D2 — Each source owns its counter at its own mutation point

A counter is incremented by the code that performs the mutation, in the same function, as `objectRevision` is in the registry today. ⛔ It is never a list of call sites that remember to invalidate a cache (ADR-0127 D2). A new mutation path that forgets to bump is a defect in that source, findable by reading that source alone; a cache-side invalidation list makes the same omission invisible.

A source that exposes no counter makes the cache **decline**: the answer is computed uncached, exactly as the overlay row cache declines when the engine exposes no middleware seam. ⛔ The cache never substitutes a guess (a timer alone, a counter of a different source) for a source's own counter.

The counters are in-process. ⛔ None of them goes on the wire, and none of them is a cross-node metadata version: `content/docs/kernel/cluster.mdx` §6.1 retired that once, and it returns only through its own enforce route.

### D3 — Only the caller-independent part is cached

What is cached is a result that every caller of the environment would receive before any per-caller step: item reads, candidate lists and the parts of the compile that read only metadata. **The per-caller gate, the field mask, translation into the caller's locale and the `ETag` are computed on every request**, over the cached part (amended 2026-12-20: on every request that builds an answer; the note below names the one request that builds nothing).

⛔ No whole answer is cached per caller, whether keyed on a user, a permission fingerprint or a resolved execution context. That option was put to the maintainer and not ruled; it needs a new ruling, with staging readings, before anyone builds it (amended 2026-12-20: put again with those readings and not taken; see the note below). A cached part that turns out to read the caller (an `ExecutionContext` member, a security-service answer) is outside this record and is not cached.

**Amended** (2026-12-20, ruling records [comment 7867418931](https://github.com/objectstack-ai/objectstack/issues/42127#issuecomment-7867418931) and [comment 7877948308](https://github.com/objectstack-ai/objectstack/issues/42127#issuecomment-7877948308) on [#42127](https://github.com/objectstack-ai/objectstack/issues/42127)): a door may remember the validator it last issued to a caller, and nothing of the answer.

**A door, a route that answers a metadata read under a validator, may keep, in process and per caller, a memo of three things: the validator it last issued to that caller, the change stamp that answer was built under, and the entry's age. The memo holds no body and no part of one.** A request whose `If-None-Match` names the remembered validator, while the stamp is unmoved and the entry is inside its time bound, is answered `304` without building, masking or hashing the answer. Every other request builds the answer exactly as before the memo existed, and the door then remembers what it issued, within the bounds below.

- **The published validator does not move.** It stays the hash of the body served to this caller, computed after every per-caller step (`packages/types/src/representation-validator.ts#representationEtag`; the bundle's own sentence in `packages/spec/src/api/app-bundle.zod.ts` is unchanged). The memo remembers a validator that a build produced. ⛔ It never derives one, and no counter goes on the wire (D2). A door that issued no validator has nothing to remember.
- **D1 and D2 bind the memo as they bind the cached part.** The stamp is the change counters' values, read before the build begins: one for each source the answer read, the per-caller sources included. A build that a counter moved under leaves no memo. A source that exposes no counter makes the memo **decline**: the door builds on every request, as it does today. The time bound is D1 (b)'s and its knob is D6's: the memo adds none, and at `0` no memo is kept. An entry outlives a bound only through D5's confirmation, and no entry is kept past the age cap of the compiled-answer cache (`packages/metadata-protocol/src/meta-compile-cache.ts#META_COMPILE_CACHE_MAX_AGE_BOUNDS`).
- **The key is the whole resolved caller.** It is the user, the active organization and the kind of credential, with the environment, the route, the query and the locale. ⛔ The key never names the caller by a permission fingerprint, a role set or any other value that two users can share: it always carries the user. An entry is compared only against a request that resolves to the same key, and the validator in it was issued to that key for a body built for it. An input the table below missed therefore leaves one caller answered `304` on an answer they were themselves issued earlier, until the stamp moves or the entry ages out; it cannot hand a caller a validator issued to someone else.
- **A stale entry can do only what a `304` can.** A `304` carries no body, so a stale one sends nothing the caller does not already hold. It lets no one read data or land a write after a grant was withdrawn, which is the test ADR-0127 D1 sets for a cached authorization answer. The memo is therefore a metadata leg under this record's D6, and the two halves ADR-0127 D1 demands are owed to it all the same, through D1 and D2 here.
- **Every input is classified in a closed table.** A port is a function the transport supplies, through which the builder reads the caller or a source. Each port is one of three: part of the key, observed by the stamp through that source's own counter, or a reason to decline. A source whose answer can change with the clock and no write (a grant with an end date, ADR-0127 D5) has no counter that moves on that change, so its port cannot be classified as observed by the stamp. The table is a closed record over the port names, so a port added later does not type-check until it is classified. The change that puts the memo on a door posts that door's table on its card before any code.
- **The caller is resolved on every request.** A hit pays authentication and caller resolution exactly as a build does, and nothing after them: the memo is read only for a caller the request has already resolved. ⛔ Nothing under this record caches an identity, a session or a permission answer. ADR-0127 governs those, and its D7 keeps the session of record uncached.
- **The memo is this process's own.** After a restart or a deploy, or on another replica, there is no entry: the door builds once and answers as it does today, with a `304` when the body is unchanged.

The ban above stands as written: ⛔ no body, and no part of one, is stored per caller. That option was put to the maintainer again on 2026-12-19, with the staging readings this section asked for, and the ruling took the memo instead. Three things go back to the maintainer before anyone builds them: a body stored per caller, a counter on the wire, and a key made from a permission fingerprint that users share.

### D4 — The registry hydration of `getMetaItems` stays outside the cached path

`getMetaItems` registers overlay rows back into the SchemaRegistry (`hydrateOverlayIntoRegistry`). A cache hit must leave the registry populated exactly as a miss does. The cache sits downstream of that registration or replays nothing that performs it; either way a hit registers what a miss registers, and a pin proves it (D7).

### D5 — On expiry, confirm cheaply; do not recompile

When an entry's time bound passes, the cache first confirms that nothing it depends on moved: every in-process counter at its stamped value, and one read that observes the out-of-process writers the bound exists for (the stored rows). If nothing moved, the entry is kept for another bound. Only a moved counter or a moved store reading recompiles.

The confirmation must observe every out-of-process change D1 (b) names for the sources the entry read. ⛔ An entry that read a source the confirmation cannot observe (a loader reading files a deployment can edit under a running process, with no watcher telling this process) is recompiled at its bound and never renewed; or that source makes the cache decline. A renewal is a claim that nothing moved, and it may be made only about what was looked at.

The confirmation must be strictly cheaper than the compile it avoids; if it is not, the cache has no reason to exist. This clause is what makes the cache serve the customer's usual path (a reload after the bound) and not only a warm repeat.

### D6 — The knob is deployment config, and `0` is a real path

One `OS_*` environment knob per cache (`OS_METADATA_COMPILE_CACHE_TTL_MS` unless the implementing change finds a reason to name it otherwise, registered in `content/docs/deployment/environment-variables.mdx`). At `0` the cache is off and the request issues the same reads, in the same order, as before the cache existed (ADR-0127 D6). The metadata leg may ship enabled (ADR-0127 D6); its default is chosen and stated by the implementing change.

### D7 — Pins

Per ADR-0127 D9, the implementing change carries, at least:

- for every source, one pin that a change to that source retires the entry, and one control showing that a change elsewhere does not;
- `cached ≡ uncached` over the existing fixtures, and zero source reads on the second call;
- the registry populated after a hit (D4);
- a source with its counter hidden makes the cache decline (D2);
- at `0`, the uncached read sequence (D6);
- on expiry with nothing moved, no recompile; with the store moved, a recompile (D5);
- an entry that read a source the confirmation cannot observe is recompiled at its bound, not renewed (D5).

A revocation-shaped pin asserts the end of the chain: the changed metadata is in the next answer, not merely that an entry was cleared.

**Amended** (2026-12-20, with D3): the change that puts the memo on a door carries the pins above, read for the memo. `cached ≡ uncached` is: a hit answers the status and headers a build would have answered. Zero source reads is: the builder is not called. By the ruling it carries at least:

- the builder is a spy, and a hit does not call it;
- for every input in the key, one pin that a change to it is answered by a build, and that the changed answer is what is sent;
- for every counter in the stamp, one pin that a move is answered by a build, and that the changed answer is what is sent;
- a source with its counter hidden makes the memo decline (D2);
- the port table is a closed record: a port missing from it does not type-check;
- no entry is kept past the age cap of the compiled-answer cache.

### D8 — What happens to the overlay cache's own text

`meta-overlay-cache.ts` keeps caching only the row set, and its warning against moving its own cache below the merge stands: that cache has one counter and must not serve sources it cannot see. Its section heading is rewritten to say that the row-set-only shape is this module's, and a paragraph added after the section's unchanged closing sentence says that a cache of a merged answer elsewhere is governed by this record and never moves this cache below the merge.

## Consequences

- The card's acceptance is rewritten by the same ruling: the "`meta` under 20 ms" line is withdrawn (it presupposed a per-caller cache), and each change under the card reports before and after `meta` for an immediate repeat, a 304, and a reload more than one minute after the previous call.
- Each source named in the Context table that lacks a counter gains one at its own mutation point, or the cache declines while that source is read. The implementing change says which sources it covers and which make it decline.
- The first change under the card, a memo of the cascade-delete closure on `objectRevision` ([#34437](https://github.com/objectstack-ai/objectstack/pull/34437), merged as `d18d54bd`), already obeys this record: one source, its own counter, a copy per caller.
- The rule costs work at every source and buys a cache whose staleness has a named owner per source. A per-caller cache stays unbuilt until a new ruling.

**Amended** (2026-12-20). What the memo of D3 adds, under [#42127](https://github.com/objectstack-ai/objectstack/issues/42127):

- The work is ordered, one change each. The translation service gains its change counter at its own write point (D2). Then the memo lands on the app bundle door (`packages/rest/src/meta-app-bundle-routes.ts#registerMetaAppBundleRoute`), its first consumer. Then on the `/meta` list and item doors (`packages/rest/src/meta-collection-routes.ts`, `packages/rest/src/meta-item-read-routes.ts`), then on the translations read (`packages/runtime/src/domains/i18n.ts#translationsAnswer`). A door whose table still carries a port that declines keeps building on every request. The translation service is the first such source; the other uncounted sources Context names for the bundle are the bundle door's to classify in its table.
- Acceptance is judged on a bundle of staging size, at least 700 KB: the bundle `304` alone, median server time with the memo at most 20 % of `main`'s on the same machine. A small app's ratio is reported and not judged. Its floor is caller resolution, about 31 % of `main` in the reading in Context, and the work does not stop on it. The change that puts the memo on the bundle door reports before and after for both bundle sizes, alone and inside the twelve-read wave.
- One reading comes before that change and gates nothing: the profile in Context, repeated with the grants cache (ADR-0127 D6) at staging's value and with a fixed delay per statement standing in for a remote store, alone and in the wave. A payer it names in the wave is filed as its own card. If that payer is caller resolution with the grants cache already on, it is a new decision, and it starts from ADR-0127 D6 and D7.
- A door's own text that says its validator is computed on every request is rewritten by the change that puts the memo on that door, never ahead of it. What those texts protect does not move: the validator is a hash of the served body, and nothing cheaper is ever issued.
- The last line above now reads: a per-caller cache of an answer stays unbuilt until a new ruling. The memo is not one.

## Alternatives considered

**A per-caller whole-bundle cache** (option A on the decision card). It is the only route to the withdrawn 20 ms target. It adds a permanent contract that the caller fingerprint covers every security answer, and its failure mode is serving another scope's navigation and field definitions with no error. Not ruled; needs staging readings and a new ruling.

**Amended** (2026-12-20). Put again on [#42127](https://github.com/objectstack-ai/objectstack/issues/42127) with staging readings, as a per-caller store of the validator and the body (option B there). Not taken: a missed input would send one cohort's navigation and hidden field definitions to another as a normal answer, and every entry would hold a whole body in memory. It is first on the ruling's list of what goes back to the maintainer.

**Stop after the cascade-delete memo** (option D). Leaves every bundle request, the expired path included, recompiling the whole app.

**A time bound alone.** Rejected by ADR-0127 D1: publish visibility becomes a timer, and a 30 s bound helps no real reload.

**A cache-side invalidation list.** Rejected by D2 and ADR-0127 D2: the omission it invites is silent.

**A validator made of change counters and caller inputs, computed before the build** (option A on [#42127](https://github.com/objectstack-ai/objectstack/issues/42127); added 2026-12-20). Not taken. It puts counters on the wire, which D2 forbids: every deploy, restart or switch of replica would read as a change and send the whole body again. A missed input would be a stale `304`, or a wrong match between two replicas whose counters happen to coincide.

**Leave the `304` building its answer** (option D on #42127; added 2026-12-20). Not taken: every reload by every signed-in user would go on paying the build, 239–287 ms alone on staging.
