---
'@objectstack/service-automation': patch
'@objectstack/plugin-sharing': patch
---

perf(service-automation,plugin-sharing): a resumed run and a person's queues cost fewer database round trips

Clause-②: no
Metadata-protocol: none

- The questions a door asks about a paused run (its organization, its delegation, its screen) are answered from one read of the run's rows inside one inbound request. The read is held from the first call of `suspendedRunOrganization` in the request, which the resume route, the screen read and the MCP door make, and which a host's own code may make too: later reads of that run in the same request are then answered from it. It ends after 30 seconds, and at any write of a run's rows by this process. The resume, a cancel and a put-back still read the run as it is stored at that moment.
- The first pause of a run, its history row and the next pause of a resumed run are inserted without first looking for a row that cannot be there yet. Where one is there after all, it is updated as before.
- Which ownership queues a person is in is read once per inbound request instead of on every read and write of that request. A write to any object the answer comes from, by any request of the process, ends that, and nothing outlives the request.
