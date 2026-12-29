---
'create-objectstack': patch
---

fix(create-objectstack): a project made with `create-objectstack@next` no longer names a runtime image that does not exist

Clause-②: no
Metadata-protocol: none

The daily `next` snapshot is published to npm only, with no runtime image. The scaffolder still wrote the snapshot's version into the `FROM` line of the new project's `Dockerfile`, so `docker build` failed. It now leaves that line at `latest` for a snapshot and says so when it finishes. Stable versions and release candidates are pinned as before.

A project already made from a snapshot: change the tag in `FROM ghcr.io/objectstack-ai/objectstack:<version>` to a released version.
