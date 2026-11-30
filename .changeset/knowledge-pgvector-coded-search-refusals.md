---
'@objectstack/knowledge-pgvector': patch
---

fix(knowledge-pgvector): a search the database fails is a coded refusal, never an empty answer; its statement has a time limit; the pool size is a setting

Clause-②: yes
Metadata-protocol: none

- A search the store's database fails is now refused with an ADR-0112 code, chosen by the error's SQLSTATE: a statement past its time limit or cancelled (`57014`) is `TIMEOUT` (504); a full pool whose wait timed out, a dropped or refused connection, or a database out of capacity (`too_many_connections`) is `SERVICE_UNAVAILABLE` (503); any other database error is `DATABASE_ERROR` (500). Before, these errors carried no code, so the knowledge service logged them and skipped the source, and the caller was answered as if nothing matched. The message is one sentence naming the source; the SQLSTATE, the driver's text and the setting to change are in `remedy`.
- A search's ranking statement now runs under PostgreSQL's `statement_timeout`, set with `SET LOCAL` in the statement's own transaction (no session state, so it holds behind a transaction-mode pooler). Default 10000 ms: the plugin option `statementTimeoutMs`, else the setting `OS_KNOWLEDGE_STATEMENT_TIMEOUT_MS`. Before, a search statement had no limit.
- The store's pool size is read from the setting `OS_KNOWLEDGE_POOL_MAX` when the plugin option `poolMax` is not given; the default stays 4. A setting that is not a positive integer stops the boot, naming it. The README states how to size it against `max_connections` across replicas.
