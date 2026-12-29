# Licensing

This repository is licensed under the Apache License, Version 2.0
([LICENSE](./LICENSE)), `ui/` (the Console and `@object-ui/*`) included.

`ui/` was licensed under the MIT License before. Every version of a package under `ui/` that was
published under MIT stays available under MIT, and code contributed under MIT keeps its notice in
[ui/LICENSE-MIT](./ui/LICENSE-MIT), which ships in each of those packages. Code taken from other
projects keeps its own licence; `ui/` lists its share in
[ui/LICENSE-THIRD-PARTY.md](./ui/LICENSE-THIRD-PARTY.md).

This repository contains everything you need to **build, run, and self-host
your own applications** under that license: the protocol (`@objectstack/spec`),
kernel, SDK, CLI, production runtime (`os start`), the Console (`ui/`), and the
official Docker image definition ([`docker/`](./docker), published as
`ghcr.io/objectstack-ai/objectstack`). There is no feature gate between
development and production in this repository.

**ObjectOS** is the runtime's product name, in three editions. **ObjectOS
Community** is what this repository ships, under the license above.
**ObjectOS Cloud** (managed) and **ObjectOS Enterprise** (self-managed) are
commercial editions and are not part of this repository; they, the official
cloud services, and marketplace commercial terms are governed by their own
agreements. See [docs.objectos.ai](https://docs.objectos.ai).

The full Apache 2.0 license text is available in [LICENSE](./LICENSE).
