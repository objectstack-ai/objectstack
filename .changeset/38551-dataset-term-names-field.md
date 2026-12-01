---
'@objectstack/service-analytics': patch
'@objectstack/runtime': patch
'@objectstack/mcp': patch
'@objectstack/spec': patch
---

feat(service-analytics): a word that names the field a filtered measure candidate sums is answered from that field, not asked about

Clause-②: yes (widening) — `DatasetToolsDeps` gains an optional `readFieldLabel`
Metadata-protocol: none

`list_datasets` no longer offers, as a candidate to ask back about, a measure that carries a `filter` and whose aggregated base field the word names: the word equals, or is inside, that field's label or its name (ADR-0149 D3, the amendment note of 2026-12-01). "hours" beside a measure "Billable hours" that sums the field `hours` under a filter is now answered from the field: `nextStep.note` names the field (object and field name), says to answer it with the object query tools labelled as not from a governed metric, and mentions the measure as a narrower declared metric. The measure stays listed in its dataset's entry; it is only absent from `candidates` for that word.

The decision values are unchanged and read as declared: a word left with no candidate is `no_measure`; a word left with dimension candidates stays `candidates_only`, with the field named and no question; a word left with another measure candidate is still asked about, and the field answers only if that question settles nothing. Unchanged, and still asked about: a measure with no `filter` over the named field, a measure over a relationship path, and a word that names different fields through different measures. The take-out runs before the per-word cap of candidates, so a measure taken out uses no slot.

Field labels are read by a new optional `DatasetToolsDeps.readFieldLabel` (the authored label and the translation-bundle label for the answer's locale). Both MCP doors (HTTP and stdio) wire it from the object `describe_object` serves; a host that does not tests the field's name only, as the `list_datasets` description says. The `list_datasets` description and the MCP `initialize` selection rule carry the rule in the same sentence, and the `candidates` and `nextStep.note` descriptions in `@objectstack/spec` say it.
