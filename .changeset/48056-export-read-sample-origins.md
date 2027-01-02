---
'@objectstack/cloud-connection': patch
---

feat(cloud-connection): export `readSampleOrigins`, the rule that tells a sample record from one somebody entered

Clause-②: yes (widening)
Metadata-protocol: none

- `@objectstack/cloud-connection` exports `readSampleOrigins` and the types `SampleOrigin`, `SampleCandidate` and `SampleOriginEngine`. For each row it answers `sample`, `not-sample` or `unclear`. Delete only what it calls a `sample`.
- A caller that holds row ids and no seed records passes the ids alone. Each row is then judged by the id that the load recorded and by the audit log. A row with no recorded id, and nobody named as its creator, is `unclear`: that includes the samples loaded before ids were recorded, by a seed publish, or in a database with no organization.
- Purging the sample data of an installed app works as before.
