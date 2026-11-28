# Environment Artifact — System Protocol

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

## Environment Artifact Envelope

THE single declaration of the environment artifact envelope (#4740,
#4535 C10 — maintainer route A′). `@objectstack/spec/system` is now its
ONLY entry point: `@objectstack/spec/cloud` re-exported this file until
#16325 removed that subpath, and no other entry has ever declared or
re-exported the name, so the chosen entry point can never change the
shape a consumer gets (the #4411 dual-source trap, closed for this name —
pinned by `holdersOf` in `./environment-artifact.test.ts`).

Describes the response shape of
`GET /api/v1/cloud/environments/:environmentId/artifact` — the assembled
artifact ObjectOS pulls from the control plane, and the shape the runtime
metadata loader parses at boot (`packages/metadata/src/plugin.ts`,
`_parseAndRegisterArtifact` — the one runtime Zod parse of this envelope).

Distinct from the marketplace `PackageArtifactSchema` (a .tgz file
listing). This envelope wraps the compiled `ObjectStackDefinitionSchema`
produced by `objectstack compile` together with control-plane assigned
identity (`commitId`, `checksum`).

### Boundary

- **Artifact (this schema):** compiled environment metadata plus
  provenance. Immutable, content-addressable via `commitId` and
  `checksum`.
- **Deployment Config (NOT in this schema):** business DB coordinates,
  credentials, environment identity, secrets. Injected at runtime.
- **Consent state (this schema, `grantedPermissions`, #14865):** the
  install-time GRANTED permission set per plugin, keyed by the plugin
  manifest `id` — written by the control plane at consent-compile time,
  read by the loader at materialize time. Control-plane state re-emitted
  on every artifact assembly, not compiled metadata: it sits beside
  `metadata`, outside the `checksum` digest. Absent ≠ `{}` — see the
  key's docblock.

See `content/docs/concepts/architecture-overview.mdx` § "Environment
Artifact" for the runtime-inputs boundary.

### History (#4740)

This file previously documented a richer "v0" envelope — a
`{ algorithm, value }` checksum object, a category-bag `metadata`, inlined
`functions[]`, a required plugin/driver `manifest`, and a reserved
`payloadRef` indirection — that NO producer or consumer ever implemented:
`objectstack compile` ships function code as standalone runtime modules
referenced from the compiled definition, and the control plane has always
served the wire shape below (string SHA-256 checksum, `metadata` = the
compiled definition). The declaration converged to the live wire shape;
the never-implemented keys are tombstoned below (ADR-0049
enforce-or-remove: declared = enforced, or absent).

> **Source:** `packages/spec/src/system/environment-artifact.zod.ts`

## TypeScript Usage

```typescript
import { Sha256DigestSchema } from '@objectstack/spec/system';
import type { Sha256Digest } from '@objectstack/spec/system';

// Validate data
const result = Sha256DigestSchema.parse(data);
```

---

## Sha256Digest

SHA-256 digest (64 hex chars)

**Type:** `string`


---

