// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Platform SERVICE capability vocabulary — the canonical tokens accepted in a
 * stack's `requires: [...]` declaration (framework#3265).
 *
 * ONE vocabulary across every runtime that resolves `requires`: the standalone
 * `os serve` / `os start` path (`@objectstack/cli`) and cloud's multi-tenant
 * `objectos-runtime` capability loader. Both loaders key their provider
 * registries by these tokens, so a stack declaration means the same thing
 * wherever it boots. (These are platform SERVICE capabilities — NOT the
 * ADR-0066 authorization capabilities declared in `capabilities: [...]`.)
 *
 * Canonical spelling is lower-case kebab-case (`ai-studio`, `pinyin-search`,
 * `hierarchy-security`). The legacy camelCase spellings (`aiStudio` / `aiSeat`)
 * that shipped transitionally were honored as deprecated aliases for one cycle
 * (framework#3265) and have been REMOVED (framework#3308) — they are now plain
 * unknown tokens, rejected by `defineStack` like any other typo.
 *
 * Growing the platform: when a new `requires`-resolvable service ships, add
 * its token HERE as well as to the runtime's provider registry — the CLI's
 * vocabulary-drift test fails if the registries and this list fall out of
 * sync. An unknown token is REJECTED by `defineStack` at authoring time
 * (framework#3265) — the vocabulary is the union of every token the framework
 * CLI and cloud's objectos-runtime resolve, so a token outside it is a typo or
 * stale reference no runtime provides (Prime Directive #12: surface producer
 * mistakes at authoring, loudly). The serve resolver still only WARNS on an
 * unknown token in a raw artifact — a pre-built/older-spec artifact must not
 * crash-boot a running server over a no-op token; authoring is the gate.
 */
export const PLATFORM_CAPABILITY_TOKENS: readonly string[] = Object.freeze([
  // Tier-gated capabilities (framework `serve.ts` CAPABILITY_TO_TIER)
  'ai',
  'ai-studio',
  'i18n',
  'ui',
  'auth',
  // Service capabilities (framework `serve.ts` CAPABILITY_PROVIDERS)
  'automation',
  'analytics',
  'audit',
  'cache',
  'storage',
  'queue',
  'job',
  'messaging',
  'triggers',
  'realtime',
  'mcp',
  // `marketplace` and `package-registry` are two capabilities, not one token
  // spelled twice (#17676 ruling A' item 1). A package is a first-class
  // persistent entity whether or not the deployment has a store, so the
  // PERSISTENCE half — the `sys_packages` container and the boot hydration
  // that replays it — is a core capability named for what it is and mounted
  // always (see {@link PLATFORM_ALWAYS_ON_CAPABILITIES}); `marketplace` is
  // left naming only the optional catalogue / browsing half.
  'marketplace',
  'package-registry',
  'email',
  // Inbound mail (ruling 6116489638 on the inbound-mail record): the mirrored
  // message, its record associations and their read gates. Not on the
  // always-on slate — its objects are registered only where an app asks for
  // mailboxes (ADR-0029 D2).
  'mailbox',
  'sms',
  // Mobile push (ADR-0012 §4, §6): the kernel's `push` service, the transport
  // half of the messaging `push` channel, built from the stack's `push` key.
  // Requested, never always-on: it delivers only with the operator's own
  // vendor credentials, and a boot with none refuses it.
  'push',
  'sharing',
  'pinyin-search',
  // `reports` was RETIRED (#20102) — see RETIRED_PLATFORM_CAPABILITY_GUIDANCE.
  'approvals',
  'settings',
  'webhooks',
  // Record context (ADR-0160 D5): the `record-context` service, which serves
  // `get_record_context` over MCP from the app's `aiContexts` packs.
  // Requested, never always-on: whether an app exposes a read tool is the
  // app's own declaration, not a side effect of shipping packs.
  'record-context',
  // Knowledge (ADR-0161): the `knowledge` service and one vector store, chosen
  // by the platform database — pgvector on PostgreSQL, otherwise a libSQL file
  // of its own. Requested, never always-on: the token mounts it, and so does a
  // `knowledge_source` item in the stack (K8 item 12; the provider row's
  // `mountedBy`). Without either, no knowledge service, no store and no
  // Knowledge settings page.
  'knowledge',
  // Print: the `print` service and its door, `POST /api/v1/print/records`
  // (`@objectstack/service-print`). Always-on (see
  // {@link PLATFORM_ALWAYS_ON_CAPABILITIES}): composing it loads no browser
  // driver and runs no browser. The engine is the operator's own, named by
  // `OS_PRINT_CHROMIUM_PATH` or `OS_PRINT_BROWSER_ENDPOINT`; with neither the
  // door answers `503` and the console prints from the browser instead.
  'print',
  // The record depths `unit`, `unit_and_below` and `own_and_reports`
  // (ADR-0057). Record sharing applies them, so nothing has to declare this
  // token, and declaring it mounts nothing. Accepted for one protocol major, so
  // that a stack which declares it keeps building; then retired with an
  // ADR-0087 conversion.
  'hierarchy-security',
  // Cloud-runtime capabilities (no open-edition provider: `ai-seat` /
  // `governance` / `audit-compliance` / `access-policy-console` are resolved by
  // cloud's objectos-runtime loader only — this repository installs nothing for
  // them)
  'ai-seat',
  'governance',
  'audit-compliance',
  'access-policy-console',
]);

/**
 * Tokens that WERE platform capabilities and have been retired, each mapped to
 * the prescription an author who still declares it is shown.
 *
 * A retired token is outside {@link PLATFORM_CAPABILITY_TOKENS}, so `defineStack`
 * refuses it like any unknown token — but "check for a typo" is the wrong
 * answer for a word that used to be right, and it leaves the author (very often
 * a model repeating an older example) with no idea what replaced it. A row here
 * turns that refusal into the retirement notice. Keys are DISJOINT from
 * {@link PLATFORM_CAPABILITY_TOKENS} — pinned in `reports-capability-retirement.test.ts`
 * — so a token can never be both declared and retired.
 *
 * Declaring a retired token is refused, never tolerated: there is no provider
 * to mount, so accepting it would be a capability the runtime does not deliver
 * (Prime Directive #10). The ADR-0087 record of each retirement is its D3
 * semantic entry (`packages/spec/src/migrations/entries/semantic/`).
 */
export const RETIRED_PLATFORM_CAPABILITY_GUIDANCE: Readonly<Record<string, string>> = Object.freeze({
  reports:
    "requires: 'reports' was removed in @objectstack/spec 17.5.0 — the capability mounted the "
    + 'saved-report stack (persisted raw object queries rendered as CSV / JSON / HTML and '
    + 'e-mailed on a schedule), which had no consumer and was retired whole. Delete the token. '
    + 'A report is `report` metadata (`ReportSchema`: dimensions and measures over a dataset, '
    + 'served by the analytics service that every server mounts); a saved ad-hoc object query '
    + 'is a ListView on that object.',
});

/**
 * True when the token is part of the platform capability vocabulary. There is
 * no longer any alias canonicalization (framework#3308) — a token is known iff
 * it appears verbatim in {@link PLATFORM_CAPABILITY_TOKENS}.
 */
export function isKnownPlatformCapability(token: string): boolean {
  return PLATFORM_CAPABILITY_TOKENS.includes(token);
}

/**
 * Distribution edition that ships an *installable* provider for a capability.
 *
 *   - `open`       — a framework `@objectstack/*` package on the public registry
 *                    (bundled as a dependency of `@objectstack/cli`, so a
 *                    `requires` token backed by one resolves out of the box).
 *   - `enterprise` — a separately-licensed enterprise package the app installs
 *                    and wires in via `plugins[]`. No token carries it today.
 *   - `cloud`      — realized only by a cloud runtime tier; there is **no
 *                    installable version in the open edition**. This is the
 *                    boundary framework#3366 makes legible: "add it to your
 *                    dependencies" is un-followable, so the error must say so.
 */
export type CapabilityEdition = 'open' | 'enterprise' | 'cloud';

/** How a platform SERVICE capability's runtime is provided (framework#3366). */
export interface PlatformCapabilityProvider {
  /**
   * npm package whose plugin the runtime loads to satisfy this capability, or
   * `null` when the capability is a cloud-runtime tier with no standalone
   * package to install (`ai-seat` / `governance` / `audit-compliance` /
   * `access-policy-console`).
   */
  readonly package: string | null;
  /** Which edition ships an installable version of {@link package}. */
  readonly edition: CapabilityEdition;
  /**
   * Short human note on the edition boundary, surfaced verbatim inside the
   * preflight / boot error so the message carries its own context.
   */
  readonly note?: string;
  /**
   * The stack collection whose items mount this capability as its token
   * does: a stack holding one item of it is served as if it listed the token
   * under `requires`. Set only where the provider is the items' one reader,
   * so an item with no provider would be inert (ADR-0078). Today
   * `knowledge`, by `knowledgeSources` (ADR-0161 K8, item 12).
   */
  readonly mountedBy?: { readonly collection: string };
}

/**
 * Every {@link PLATFORM_CAPABILITY_TOKENS} entry → the package + edition that
 * provides its runtime (framework#3366). This is the single machine-readable
 * source of truth for the knowledge `serve`'s CAPABILITY_PROVIDERS map + tier
 * gating already encode informally, lifted so a preflight can read it *before*
 * boot and report instead of aborting — and so cloud's objectos-runtime and the
 * framework CLI classify a `requires` token identically.
 *
 * A drift test (`serve-capability-vocabulary.test.ts`) asserts this map and the
 * vocabulary stay in 1:1 sync, and that every `open`-edition entry agrees with
 * the package the serve resolver actually loads — so the two can't diverge. One
 * entry has no resolver row, by rule: `hierarchy-security`, which mounts nothing.
 *
 * One population is structurally OUTSIDE this map's key space: an out-of-repo
 * runtime wired in via `plugins[]` that backs no `requires` token has no token
 * to key a row by. {@link PLATFORM_PLUGIN_WIRED_RUNTIMES} is the sibling roster
 * that records those — same provenance shape, keyed by package name.
 */
export const PLATFORM_CAPABILITY_PROVIDERS: Readonly<Record<string, PlatformCapabilityProvider>> =
  Object.freeze({
    // ── Tier-gated capabilities (serve.ts CAPABILITY_TO_TIER) ──────────────
    // `ai` / `ai-studio` were removed from the open edition (ADR-0025): the AI
    // runtime is cloud-only, so under the open edition there is NO version to
    // install — the boundary framework#3366 exists to surface.
    ai: {
      package: '@objectstack/service-ai',
      edition: 'cloud',
      note: 'cloud-only since 11.3.0 / ADR-0025',
    },
    'ai-studio': {
      package: '@objectstack/service-ai-studio',
      edition: 'cloud',
      note: 'cloud-only AI authoring; not part of the open framework',
    },
    i18n: { package: '@objectstack/service-i18n', edition: 'open' },
    ui: { package: '@objectstack/console', edition: 'open' },
    auth: { package: '@objectstack/plugin-auth', edition: 'open' },
    // ── Service capabilities (serve.ts CAPABILITY_PROVIDERS) ───────────────
    automation: { package: '@objectstack/service-automation', edition: 'open' },
    analytics: { package: '@objectstack/service-analytics', edition: 'open' },
    audit: { package: '@objectstack/plugin-audit', edition: 'open' },
    cache: { package: '@objectstack/service-cache', edition: 'open' },
    storage: { package: '@objectstack/service-storage', edition: 'open' },
    queue: { package: '@objectstack/service-queue', edition: 'open' },
    job: { package: '@objectstack/service-job', edition: 'open' },
    messaging: { package: '@objectstack/service-messaging', edition: 'open' },
    triggers: { package: '@objectstack/trigger-record-change', edition: 'open' },
    realtime: { package: '@objectstack/service-realtime', edition: 'open' },
    mcp: { package: '@objectstack/mcp', edition: 'open' },
    marketplace: { package: '@objectstack/service-package', edition: 'open' },
    // ⚠️ The SAME package as `marketplace` above, and that is a measured fact
    // about the distribution rather than a duplicate row: today
    // `@objectstack/service-package` ships exactly one plugin
    // (`PackageServicePlugin`), and everything it does is the persistence half
    // this token names — it creates `sys_packages`, replays it at `start()`,
    // and serves publish/get/list/delete over it. The catalogue / browsing
    // surface `marketplace` is left naming ships elsewhere entirely
    // (`MarketplaceProxyPlugin` / `MarketplaceInstallLocalPlugin` in
    // `@objectstack/cloud-connection`, mounted off a resolved marketplace URL,
    // ADR-0008). So the two rows agreeing on a package is what the carve-out
    // INHERITED, not what it decided: repointing `marketplace` at the browse
    // surface moves the runtime's own resolver with it and is #17676's
    // engine-lane half, which this row deliberately does not pre-empt.
    'package-registry': { package: '@objectstack/service-package', edition: 'open' },
    email: { package: '@objectstack/plugin-email', edition: 'open' },
    mailbox: { package: '@objectstack/service-mailbox', edition: 'open' },
    sms: { package: '@objectstack/service-sms', edition: 'open' },
    push: { package: '@objectstack/service-push', edition: 'open' },
    sharing: { package: '@objectstack/plugin-sharing', edition: 'open' },
    'pinyin-search': { package: '@objectstack/plugin-pinyin-search', edition: 'open' },
    approvals: { package: '@objectstack/plugin-approvals', edition: 'open' },
    settings: { package: '@objectstack/service-settings', edition: 'open' },
    webhooks: { package: '@objectstack/plugin-webhooks', edition: 'open' },
    'record-context': { package: '@objectstack/service-record-context', edition: 'open' },
    // [ADR-0161 K8 item 12] A `knowledge_source` item mounts it too.
    knowledge: {
      package: '@objectstack/service-knowledge',
      edition: 'open',
      mountedBy: { collection: 'knowledgeSources' },
    },
    // The driver library (`playwright-core`) only, loaded on the first browser
    // open; no browser ships with the package or the official image.
    print: { package: '@objectstack/service-print', edition: 'open' },
    // Names the package that applies the ADR-0057 record depths, which is the
    // one behind `sharing` above. It has no row in `CAPABILITY_PROVIDERS`
    // (`@objectstack/core`): the token itself mounts nothing.
    'hierarchy-security': { package: '@objectstack/plugin-sharing', edition: 'open' },
    // ── Cloud-runtime capabilities ─────────────────────────────────────────
    'ai-seat': { package: null, edition: 'cloud', note: 'cloud AI-seat tier' },
    governance: { package: null, edition: 'cloud', note: 'cloud governance tier' },
    'audit-compliance': { package: null, edition: 'cloud', note: 'cloud audit-compliance tier' },
    'access-policy-console': { package: null, edition: 'cloud', note: 'cloud access-policy console' },
  });

/**
 * Provenance row for one out-of-repo platform runtime that reaches the kernel
 * through app `plugins[]` wiring (host-app declaration) rather than through a
 * `requires` capability token. Same provenance facts as
 * {@link PlatformCapabilityProvider} minus `package` (here the package name is
 * the KEY, so it cannot be `null` and cannot drift from a duplicate field).
 */
export interface PlatformPluginWiredRuntime {
  /**
   * Which edition ships the runtime. Never `open` — an open-edition package is
   * part of the public framework distribution and is resolved through a
   * `requires` token, so it belongs in {@link PLATFORM_CAPABILITY_PROVIDERS},
   * not here. The exclusion is type-level so a mis-filed row cannot compile.
   */
  readonly edition: Exclude<CapabilityEdition, 'open'>;
  /**
   * Short human note on where the runtime ships from and how it is loaded.
   * Required, not optional: recording that provenance is this roster's entire
   * job — a row without it answers nothing.
   */
  readonly note: string;
}

/**
 * The `plugins[]`-wired out-of-repo runtimes, keyed by npm package name — the
 * companion roster to {@link PLATFORM_CAPABILITY_PROVIDERS} for the packages
 * whose loading is NOT keyed by a `requires` token (#10921, #11263).
 *
 * Why it exists: this tree names closed-source `@objectstack/` packages it does
 * not build — `serve` prints an install instruction for one of them at
 * operators — and until this roster, "is that a real out-of-repo package or a
 * fabricated name?" was answerable only by grep-and-judgement. A fabricated
 * package name (`@objectstack/framework`) sat next to a real one
 * (`@objectstack/organizations`) in published docs for months looking identical
 * (#10921). A row here is the machine-readable declaration that the package is
 * real and where it ships from.
 *
 * What this roster deliberately is NOT: a resolution registry. It does not make
 * these packages `requires`-resolvable, adds nothing to
 * {@link PLATFORM_CAPABILITY_TOKENS}, and does not relate tenancy posture to
 * the capability vocabulary. Each runtime's load condition lives in the runtime
 * that loads it (`serve` loads `@objectstack/organizations` off the resolved
 * tenancy posture, ADR-0105; an app wires `@objectstack/security-enterprise`
 * into its own `plugins[]`) — the rows record that fact as prose provenance,
 * they do not encode it as a lookup.
 *
 * On the single-list rule (see {@link PLATFORM_ALWAYS_ON_CAPABILITIES} on why a
 * second description nobody checks is a defect): this roster's key space is
 * DISJOINT from the token-keyed map — package names, not tokens — and the one
 * fact the two can state twice (the edition of a package that also backs a
 * token; no package does today)
 * is drift-tested to agree, in `serve-capability-vocabulary.test.ts` alongside
 * the map's own 1:1 pins. The same test derives membership the other way too:
 * every `enterprise`-edition provider row names a `plugins[]`-wired package (by
 * {@link CapabilityEdition}'s own definition), so each must have a row here.
 *
 * Growing it: a new out-of-repo `plugins[]`-wired runtime adds its row HERE in
 * the PR that first names the package at operators or in published docs.
 */
export const PLATFORM_PLUGIN_WIRED_RUNTIMES: Readonly<Record<string, PlatformPluginWiredRuntime>> =
  Object.freeze({
    '@objectstack/organizations': {
      edition: 'enterprise',
      note:
        'multi-org runtime (ADR-0105 D12, amended by ADR-0132); `serve` loads it from the ' +
        'host app when the resolved tenancy posture is `group`/`isolated` — no `requires` ' +
        'token. ⚠️ ONE NAME, TWO PACKAGES, and the row stays `enterprise` because it ' +
        'records the ENTITLED variant: the framework publishes an Apache-2.0 package of ' +
        'this name (`packages/plugins/organizations`), and an enterprise/cloud deployment ' +
        'resolves the same name to a private licence-gated subclass through its own ' +
        '`workspace:*` declaration. Which one is mounted is decided by the manifest that ' +
        'declares the name, never by the framework',
    },
    '@objectstack/security-enterprise': {
      edition: 'enterprise',
      note:
        'closed-source enterprise security runtime; the app wires it in via `plugins[]`. ' +
        'It backs no `requires` token: the record depths of `hierarchy-security` (ADR-0057) ' +
        'are applied by `@objectstack/plugin-sharing`',
    },
  });

/**
 * The foundational capability slate: what every server-side runtime is expected
 * to mount whether or not an app names it in `requires`.
 *
 * These are the services the platform assumes exist — background work, settings
 * persistence, transactional mail, file uploads, notifications, analytics — so
 * an app that never declares them still behaves the way its authors (and the
 * Studio surfaces) expect.
 *
 * Published here rather than left on `Serve.ALWAYS_ON_CAPABILITIES` for the same
 * reason {@link PLATFORM_CAPABILITY_PROVIDERS} was: **more than one runtime
 * mounts this slate.** The CLI's `serve` builds one kernel per process; cloud's
 * objectos-runtime builds one per tenant environment, from its own wiring, under
 * a CLI comment that merely said such hosts "mirror this list" — a claim nothing
 * checked. An app that works under `objectstack serve` can therefore lose
 * capabilities once hosted, silently, with no error anywhere (cloud#925,
 * framework#3786). A second description nobody checks is how that happens; one
 * exported list is how it stops.
 *
 * On the shape of that divergence, since an earlier revision of this comment got
 * it wrong: cloud does not keep a rival slate ARRAY to diff against. Its hosted
 * set is assembled from the host's `defaultRequires` plus the capability
 * loader's dependency patches, so the comparison has to be against what actually
 * mounts, not against the nearest list-shaped thing. (The array this comment
 * once cited, `mountDefaultEnvironmentPlugins`' `ORDER`, has no production call
 * site — diffing it proved nothing.) Measured against the real wiring,
 * `analytics` IS force-mounted there and was never the gap; `messaging` loads
 * only when `audit` does; `sms` has no provider package in that image at all.
 *
 * This is the FLOOR, not the ceiling: a host may mount more (cloud adds
 * `observability`), and `objectstack serve --preset minimal` opts out of the
 * slate, though not of all of it: `resolveServedCapabilities` (`@objectstack/core`)
 * still mounts `job` and `queue` first when `email`, `approvals` or `auth` is
 * present, and mounts `email` whenever `auth` is.
 */
export const PLATFORM_ALWAYS_ON_CAPABILITIES: readonly string[] = Object.freeze([
  // Order is a CONTRACT, not a count. `queue`/`job`/`cache`/`settings` are the
  // bind TARGETS — the services other entries bind into from their own
  // `kernel:ready` hook — so every entry that is not one of them is mounted
  // after all of them. A new entry joins the tail; a new BIND TARGET joins the
  // line below. Pinned as that rule (never as a prefix length) in
  // `platform-capabilities.test.ts`.
  'queue', 'job', 'cache', 'settings',
  // `email`, `storage` and `sms` each read a settings namespace from their own
  // `kernel:ready` hook, so each is mounted after `settings` and declares the
  // edge as well (ADR-0116; `serve-settings-ordering.pin.test.ts` in the CLI).
  'email', 'storage',
  'sms',
  'sharing',
  // `messaging` is foundational post-ADR-0030: notifications flow through a
  // single ingress (`NotificationService.emit`) — collaboration `@mention` /
  // assignment (plugin-audit) and the `notify` flow node both deliver through
  // the messaging pipeline, and the Console bell reads its materialization
  // (`sys_inbox_message`). Without it those notifications silently no-op.
  'messaging',
  // `analytics` is foundational post-ADR-0021: the AnalyticsService backs the
  // dataset/cube query endpoints (`/api/v1/analytics/*`). It must exist even
  // when an app declares no `analyticsCubes`, because a `dataset` can be
  // authored/previewed inline (Studio) and compiled on the fly. Without it the
  // dataset preview + dashboard/report analytics widgets silently no-op.
  'analytics',
  // `package-registry` is foundational per #17676 ruling A' (decision batch
  // #125 item 2): a package is a first-class persistent entity whether or not
  // the deployment has a marketplace, so `sys_packages` and its boot
  // hydration must exist on a stock boot. Without it `protocol.installPackage`
  // / `updatePackage` fall back to their in-memory branches and an
  // admin-created package does not survive a restart. It binds into nothing on
  // this slate (its only hard requirement is the ObjectQL engine, which is not
  // a capability token), so it joins the TAIL like any other reader.
  //
  // Mounting: a slate entry joins every boot's served tokens
  // (`resolveServedCapabilities`, `@objectstack/core`) unless the preset is
  // `minimal`, and the CLI mounts it through `CAPABILITY_PROVIDERS`
  // (`@objectstack/core`, `capability-providers.ts`). That registry keys this
  // token at `@objectstack/service-package`'s `PackageServicePlugin`, the
  // provider `PLATFORM_CAPABILITY_PROVIDERS` declares and the same one
  // `marketplace` resolves to, so a stock `objectstack serve` boot mounts it;
  // an app that also declares `marketplace` gets one instance, not two.
  'package-registry',
  // `print` is foundational so that a print button on any deployment reaches
  // a mounted door: without the service a single-kernel server answers the
  // door's path with the transport's own `404`, and the user reads "Not
  // found". Composed, the service registers the door on every boot and
  // answers a deployment with no engine `503` with its own sentence, which the
  // console turns into its browser-print fallback. Composing it is cheap on
  // purpose: no browser is detected, launched or bundled, and with no engine
  // configured the driver library is never loaded (with one configured, the
  // service's start probes it, so the library loads at boot). It binds
  // into nothing on this slate, so it joins the TAIL. An app that lists
  // `PrintServicePlugin` in its own `plugins[]` keeps that one instance, with
  // its options; the resolver mounts no second (`providesCapability`).
  'print',
]);

/**
 * Outcome of classifying one `requires` token against the installed providers:
 *   - `ok`          — provider resolvable (installed); nothing to do.
 *   - `installable` — absent, but an installable version exists in this edition
 *                     (`open`/`enterprise` package) → actionable `pnpm add` hint.
 *   - `unavailable` — absent AND no installable version in this edition
 *                     (`cloud`-only, or a tier with no package) → edition error.
 *   - `unknown`     — not a platform capability token at all (a typo).
 */
export type CapabilityProviderStatus = 'ok' | 'installable' | 'unavailable' | 'unknown';

/** Structured classification of a single `requires` token (framework#3366). */
export interface CapabilityClassification {
  readonly token: string;
  readonly status: CapabilityProviderStatus;
  /** Present for every known token (absent only when `status` is `unknown`). */
  readonly provider?: PlatformCapabilityProvider;
}

/**
 * Classify one `requires` capability token by whether its provider is installed
 * and, if not, whether it *could* be in the active (open) edition — the pure
 * derivation behind both the `os build` preflight and the `os serve` boot error
 * (framework#3366). Package resolution is injected via `isInstalled` so this
 * stays side-effect-free (spec holds no I/O): callers wire it to
 * `require.resolve`. Message rendering is the caller's job — this returns only
 * the status + provider facts, so every runtime can word it in its own voice.
 */
export function classifyRequiredCapability(
  token: string,
  isInstalled: (pkg: string) => boolean,
): CapabilityClassification {
  const provider = PLATFORM_CAPABILITY_PROVIDERS[token];
  if (!provider) {
    // The drift test keeps the registry complete, so a token with no provider
    // entry is outside the vocabulary — i.e. a typo. (The `isKnown` guard is
    // defensive: a known-but-unmapped token classifies as satisfied, never as a
    // false failure.)
    return { token, status: isKnownPlatformCapability(token) ? 'ok' : 'unknown' };
  }
  if (provider.package && isInstalled(provider.package)) {
    return { token, status: 'ok', provider };
  }
  // Absent. A `cloud`-only tier (or one with no installable package) has no
  // version to add in the open edition; `open`/`enterprise` do → actionable add.
  if (provider.edition === 'cloud' || provider.package === null) {
    return { token, status: 'unavailable', provider };
  }
  return { token, status: 'installable', provider };
}
