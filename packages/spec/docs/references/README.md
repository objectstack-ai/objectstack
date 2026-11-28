# Platform and wire-contract references

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Generated property references for the `@objectstack/spec` modules that plugin authors and integrators read:
the wire protocol, the kernel and plugin contracts, and the platform's own configuration. Each page lists a
module's schemas with their keys, types, defaults and descriptions, generated from the Zod sources by
`packages/spec/scripts/build-docs.ts`.

The references an app author reads (data, UI, automation, security, AI) are on the docs site at
https://objectstack.ai/docs/references. The installed `@objectstack/spec` package carries the same schemas as
Zod sources and JSON Schema, at the version your project uses.

| Module | Pages | Description |
| :--- | ---: | :--- |
| [API Protocol](api/README.md) | 37 | REST contracts, endpoints, routing, realtime, batch, discovery. |
| [Identity Protocol](identity/README.md) | 5 | Users and accounts, organizations, positions, SCIM provisioning. |
| [Integration Protocol](integration/README.md) | 1 | The single connector protocol (ADR-0097) — catalog descriptors and provider-bound instances. |
| [Kernel Protocol](kernel/README.md) | 30 | Plugin lifecycle and manifests, capabilities and security, metadata loading, service registry. |
| [Marketplace Protocol](marketplace/README.md) | 5 | The package & marketplace format — package identity and versions, listing, publish, review, search, install, template manifests. |
| [QA Protocol](qa/README.md) | 1 | Declarative test suites — scenarios, steps, actions and assertions. |
| [Shared Protocol](shared/README.md) | 10 | Primitives used across every protocol — identifiers, HTTP, expressions, error maps, enums. |
| [Studio Protocol](studio/README.md) | 3 | Studio designer metadata — the authoring surfaces for the protocols above. |
| [System Protocol](system/README.md) | 40 | The runtime environment — logging, jobs, cache, metrics, notifications, i18n and compliance. |
