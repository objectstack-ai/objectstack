---
'@objectstack/spec': minor
'@objectstack/service-analytics': patch
'@object-ui/plugin-chatbot': patch
---

fix(spec,service-analytics,plugin-chatbot): a metric answer's "How this was computed" says whose records it covers and which dates

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine`, whose words are unchanged; no skill page lists the members of `provenance`

When the assistant answers with a governed metric, two people can get two different numbers, because each sees only the records they may see. The "How this was computed" block under the answer now says "Only records visible to you" when that applies, in every console language, and says nothing when it does not. It also shows the date window the question was answered over, next to the filter, and no longer says "No filter added to the dataset definition" when there was one.

`query_dataset`'s `provenance` (`DatasetProvenanceSchema`) gains two optional members, and both are left out when they do not apply:

- `scope`: `visible_to_you` or `all_records`, the words an object query's `source` already uses.
- `dateRanges`: one `{ name, label, dateRange }` per `selection.timeDimensions[]` entry that carries a `dateRange`, as sent.

A date dimension that only bounds the figures is now in `dateRanges` and no longer in `provenance.dimensions`, so the block does not call it a grouping. `sourceLine` reads as before. Nothing to change on upgrade: an answer stored without the new members still draws.
