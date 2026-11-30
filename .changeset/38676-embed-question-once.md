---
'@objectstack/spec': patch
'@objectstack/service-knowledge': patch
'@objectstack/knowledge-turso': patch
'@objectstack/knowledge-pgvector': patch
---

perf(knowledge): a knowledge search embeds its question once, the refill round included

Clause-②: yes (widening)
Metadata-protocol: none

Widened: `IKnowledgeAdapter` (`@objectstack/spec/contracts`) gains an optional `embedQuery(query)`, which embeds a question exactly as the adapter's `search` does (its embedder and its query prefix), and `AdapterSearchOptions` gains an optional `queryVector`. An adapter handed a `queryVector` ranks with it and does not call its embedder for the query; it checks the vector's width as it checks one its embedder answered.

The knowledge service calls `embedQuery` at most once per adapter per search and hands the vector to every `search` call of that search. A search whose first round leaves fewer than `topK` records or groups after the permission re-check (a narrowed caller, `granularity: 'record'` or `groupBy`) asks the adapter again with a larger `topK`; that second round used to embed the question a second time, about one embedding request per refilled search. Several sources on one adapter now share the one embed too. A `keyword` search, and a round that ranks nothing (an empty organization set, a scope with no ids), embed nothing. An embed that fails refuses each source it was needed for, with the same code and wording as a failed `search`.

`knowledge-turso` and `knowledge-pgvector` implement `embedQuery`. An adapter without it, such as `knowledge-memory`, is searched as before and embeds on every call.
