---
'@objectstack/service-automation': patch
---

fix(service-automation): a scheduled pull reads through its own organization's connection

Clause-②: no
Metadata-protocol: none

A connector that signs in once per organization (`auth.grant: 'authorization_code'`) was not told which organization a mapping's pull runs for. Once two organizations had connected it, every pull through it was refused, although each job names its organization. The pull now hands the connector the organization its run is recorded under, as the connector node of a flow and the source test already do, so each organization's pull reads through that organization's connection.

- The organization a job runs for must have connected the connector. If it has not, its pull is refused, and the message names the organization to connect.
- A pull whose run has no organization is unchanged.
