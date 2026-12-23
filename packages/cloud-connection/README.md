# @objectstack/cloud-connection

The runtime-side client for an ObjectStack cloud control plane (cloud ADR-0008).

Connects any ObjectStack runtime — vanilla `objectstack dev`, a self-hosted
single-environment deployment, or a multi-tenant fleet — to a control plane
for package distribution. Capability progresses with binding:

| State | Capability | Plugin / routes |
|---|---|---|
| Unbound (anonymous) | Browse the public marketplace catalog | `MarketplaceProxyPlugin` → `/api/v1/marketplace/*` |
| Unbound (anonymous) | Install public packages into THIS runtime | `MarketplaceInstallLocalPlugin` → `/api/v1/marketplace/install-local` |
| Bound (device-code) | Status, bind, org catalog, installed views, control-plane installs | `CloudConnectionPlugin` → `/api/v1/cloud-connection/*` |
| Always | SPA feature discovery | `RuntimeConfigPlugin` → `/api/v1/runtime/config` |

## Usage

```ts
import {
  MarketplaceProxyPlugin,
  MarketplaceInstallLocalPlugin,
  CloudConnectionPlugin,
  RuntimeConfigPlugin,
  resolveCloudUrl,
} from '@objectstack/cloud-connection';

const cloudUrl = resolveCloudUrl(); // OS_CLOUD_URL, 'off' disables

const plugins = [
  // Cloud-gated: these ARE the control-plane client, so a resolved URL is
  // their precondition. Skipped entirely when cloud is off.
  ...(cloudUrl ? [
    new MarketplaceProxyPlugin({ controlPlaneUrl: cloudUrl }),
    new CloudConnectionPlugin({ singleEnvironment: true, controlPlaneUrl: cloudUrl }),
  ] : []),
  // NOT cloud-gated: this is the documented air-gapped path, so it mounts
  // unconditionally. `cloudUrl || 'off'` — never the bare `cloudUrl` — because
  // the constructor re-resolves whatever it is given through
  // resolveCloudUrl(), which reads '' as "unset" and substitutes the public
  // DEFAULT_CLOUD_URL. 'off' is one of the documented disable sentinels and
  // is the value that actually resolves to no cloud.
  new MarketplaceInstallLocalPlugin({ controlPlaneUrl: cloudUrl || 'off' }),
  // NOT cloud-gated: BOTH features.marketplace and features.installLocal are
  // derived from what is actually mounted, not from this constructor call, so
  // a cloud-less runtime reports marketplace: false and installLocal: true on
  // its own — there is nothing here to keep in sync.
  // `installLocal: true` is therefore a CEILING, not a declaration: it is the
  // default, and it cannot make the flag report a route this runtime never
  // mounted. Pass `false` to hide the affordance on a box that could serve it;
  // omitting it entirely behaves the same as `true`.
  // `''` here, unlike its neighbor above, is correct as-is: this plugin does
  // NOT re-resolve controlPlaneUrl through resolveCloudUrl(), so '' means
  // "stay on this origin" rather than "unset" — do not "fix" it to 'off'.
  new RuntimeConfigPlugin({ controlPlaneUrl: '', singleEnvironment: true, installLocal: true }),
];
```

## The Console's error-reporting sink is served by this runtime

`GET /api/v1/runtime/config` carries a `telemetry` block. Unconfigured, it is
empty — which is what a deployment that never asked for error reporting serves:

```json
{ "telemetry": {} }
```

Configure a sink and the block carries it, together with the closed set of
knobs that must travel with it:

```json
{
  "telemetry": {
    "errorReporting": {
      "dsn": "https://PUBLIC_KEY@o1.ingest.sentry.io/42",
      "sendDefaultPii": false,
      "environment": "production",
      "tracesSampleRate": 0.1,
      "replaysOnErrorSampleRate": 0
    }
  }
}
```

Everything is set on the **runtime**, in one place, with no frontend rebuild —
which is the point: ObjectStack's users consume a prebuilt Console and cannot
set build-time keys.

```bash
OS_TELEMETRY_CLIENT_ERROR_REPORTING_DSN=https://PUBLIC_KEY@o1.ingest.sentry.io/42
OS_TELEMETRY_CLIENT_ERROR_REPORTING_SEND_DEFAULT_PII=true     # IP + User-Agent, off by default
OS_TELEMETRY_CLIENT_ERROR_REPORTING_ENVIRONMENT=production
OS_TELEMETRY_CLIENT_ERROR_REPORTING_TRACES_SAMPLE_RATE=0.1
OS_TELEMETRY_CLIENT_ERROR_REPORTING_REPLAY_SAMPLE_RATE=0
```

…or, from a host that composes the plugin directly:

```ts
new RuntimeConfigPlugin({ clientErrorReporting: { dsn: 'https://PUBLIC_KEY@…/42' } })
```

An explicit option wins over the matching env var, **per field** — a host that
sets only `sendDefaultPii` does not discard the operator's DSN.

Four properties worth knowing before you build on it:

- **The DSN's presence IS the grant.** There is no separate permission boolean
  (the one that shipped in #10805 was removed by #12681, not paralleled). A
  runtime that serves a DSN is asking for reports; a runtime that serves none
  is not. Two knobs in two places had two silent dead states — "permission on,
  no DSN" and "DSN in, permission off" — that look identical from the browser.
- **A runtime that declared its control plane off serves no sink.**
  `OS_CLOUD_URL=off` (or `none` / `local` / `disabled`) refuses the DSN and says
  so in the boot log, so an air-gapped box stays silent even if a hosted
  configuration is copied onto it.
- **Malformed is refused at mount, never coerced.** A DSN that is not an
  `https://PUBLIC_KEY@HOST/PROJECT_ID` URL is refused and named in the boot log,
  and so is one carrying a **secret** after the public key — this payload is read
  by every browser that loads the Console. A bad sample rate falls back to its
  default rather than taking the sink down with it.
- **Absence means no reporting.** An older runtime, a third-party host, a 404 or
  a failed fetch all read the same way. Consumers should use the reading that
  ships with the contract rather than writing their own:

```ts
import { readClientErrorReporting } from '@objectstack/cloud-connection';

// `payload` may be the parsed body, or undefined when the fetch failed.
const sink = readClientErrorReporting(payload);
if (sink) initErrorReporting(sink);
```

## The control plane's upgrade entry is published, not derived

`GET /api/v1/runtime/config` can carry an optional top-level `upgradeUrl` —
the **absolute** URL of the control plane's upgrade / billing page — beside the
`cloudUrl` the Console already reads:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `upgradeUrl` | absolute `http(s)` URL | **absent** | Where the Console sends a user who chooses "upgrade" (AI quota exhausted, plan limit hit). Declared by the host that owns the page and served verbatim; no key means "render no link". |
| `cloudHomeUrl` | absolute `http(s)` URL | **absent** | The control plane's console home page, opened by the marketplace's "Open on Cloud" link. Same contract as `upgradeUrl`: host option only, served verbatim, refused at mount when not absolute; no key means the link keeps its `cloudUrl` target. |

```json
{
  "cloudUrl": "https://cloud.example.com",
  "upgradeUrl": "https://cloud.example.com/_console/apps/cloud_control/page/pricing"
}
```

It is declared by the host that composes the plugin — there is no env var,
because the value belongs to the distribution whose control plane serves the
page:

```ts
new RuntimeConfigPlugin({ upgradeUrl: 'https://cloud.example.com/_console/apps/cloud_control/page/pricing' })
```

Why it is published rather than composed by the Console: the destination
depends on the console mount, the app slug and the page route — three facts
owned by whoever deploys the control plane — and a consumer in another repo
that guessed them landed on the control plane's API 404. Three properties,
pinned by `runtime-config-upgrade-url.test.ts` (which pins `cloudHomeUrl` to
the same three):

- **Absent by default.** A vanilla `objectstack dev`, a self-hosted box and an
  air-gapped deployment have no billing page. They serve no `upgradeUrl` key at
  all — never `""` or a guessed default — and the Console reads "no key" as "no
  link".
- **Verbatim when declared.** No trailing-slash trimming, no re-serialisation:
  what the host declared is what the Console opens.
- **Absolute, or refused at mount.** The Console opens this URL from the
  *tenant* origin, so a relative path (`/settings/billing`) would resolve
  against the tenant runtime and recreate the guessed-path 404 this key
  removes. A relative path or a non-`http(s)` scheme is refused and named in
  the boot log, and no key is served.

## A default logo per request

`branding.logoUrl` on `GET /api/v1/runtime/config` is the logo the console, the
sign-in page and link previews show. A host that serves many environments from
one plugin cannot name their logos in the static `logoUrl` option, so it passes
a resolver instead:

```ts
new RuntimeConfigPlugin({
  resolveDefaultLogoUrl: async (c) => logoFor(c.req.header('host')), // your own lookup
})
```

The first source that has a logo is served: the one saved in **Setup →
Branding**, then the resolver, then the `logoUrl` option, then `OS_LOGO_URL`.
With none, the console draws its built-in mark.

- **Asked only when needed.** A request that has a Branding logo never calls the
  resolver. `undefined` means "no logo for this request" and is not logged.
- **Absolute `https:` only.** Any other address is refused and a throw is caught:
  the deployment's own logo is served, and each of the two is logged once per
  process.
- **Public by definition.** The route is anonymous, so answer only a logo anyone
  may see. Every console load waits for the answer: cache a remote lookup and
  bound its wait.

## Saved Branding per request

The name, logo and colour saved in **Setup → Branding** are read from the
kernel the plugin is mounted on. When one plugin serves many environments and
each saves its Branding on a kernel of its own, name that kernel's services per
request:

```ts
new RuntimeConfigPlugin({
  resolveBrandingServices: (c) => {
    const kernel = runningKernelFor(c.req.header('host')); // your own lookup
    if (!kernel) return undefined;
    // `getService` throws for a service the kernel does not have. Without the
    // logo door, the saved name and colour are still served.
    let logoDoor;
    try { logoDoor = kernel.getService('settings.branding-logo-door'); } catch { /* none */ }
    return { settings: kernel.getService('settings'), logoDoor };
  },
})
```

- **Never the host's own.** With the option given, the mounting kernel's saved
  Branding is not read. `undefined`, no `settings`, or a throw means nothing is
  saved for this request, and the deployment's branding is served.
- **The rest is unchanged.** A saved value comes first, then
  `resolveDefaultLogoUrl` for the logo, then the deployment's own. A settings
  service that does not list the `branding` namespace serves nothing saved.
- **An uploaded logo** is served by `GET /api/v1/branding/logo` on the
  environment's own hostname. A kernel with its own HTTP server already has that
  door from the settings plugin. For one without, mount it yourself with
  `@objectstack/service-settings`:

  ```ts
  registerBrandingLogoDoor(
    environmentHttp, // reached by this environment's hostname only
    brandingLogoDoorOptions({ getService: (name) => kernel.getService(name) }, settings),
  );
  ```

  The door is one fixed path and does not look at the hostname. Give each mount
  a server, or a routed app, that only its own environment's hostname reaches:
  mounted twice on one shared server, the first mount answers every hostname,
  and one environment's logo shows on another's sign-in page.
- **Bound the wait.** The route is anonymous and every console load waits for
  the answer. A throw and a failed read are each logged once per process.

## Boundary (open mechanism, closed intelligence)

This package is **mechanism**: proxying a catalog, installing into the local
kernel, performing an RFC 8628 device-code bind, and reporting flags to the
SPA. The **policy** stays server-side in whatever control plane you point it
at: org-catalog filtering, entitlements for paid packages, quotas, and plan
rules. Plan-derived feature flags are injected by the host via
`RuntimeConfigPluginConfig.resolvePlanFeatures`.

`OS_CLOUD_URL=off` disables every remote call; air-gapped installs keep
working via inline manifests handed to `install-local`, and the SPA telemetry
sink above is refused rather than served.

See `docs/adr` in the cloud repository (cloud ADR-0008) for the full architecture
decision.
