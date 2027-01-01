---
"@objectstack/mcp": patch
"@objectstack/service-analytics": patch
---

Through MCP, "my" means my own records, and what is hidden is no longer called "not recorded"

Clause-②: no
Metadata-protocol: none

Two people were told something false by an assistant that reads the platform's MCP door.

- A manager who asked "how much am I owed?" was given the sum of everybody they can see, because "only records visible to you" read as "your own records". The server's instructions and the descriptions of `query_dataset`, `query_records` and `aggregate_records` now say that a question with "my" or "me" needs a filter with `{current_user_id}` on the field that holds the person as a user. `query_dataset` has always resolved that placeholder in `selection.runtimeFilter`; only `query_records` said so. The source line now reads "only records you may see, which can be other people's too", in English, both Chinese scripts and Japanese, for datasets and object queries alike.
- An employee who asked for a price hidden from them was told that the company does not record it. The server's instructions, `describe_object` and the `no_measure` note of `list_datasets` now carry one fixed sentence: these tools show only what you may read, and what is in none of them may be hidden from you. It is the same for every caller and every object, so it is no sign that something is hidden. `ifNotRecorded`, beside a refused read, says the same instead of "tell the user this data is not recorded".

Only texts change: no tool, answer member, error code or permission does. The server's instructions say a few of their other sentences in fewer words, to stay under the 4,096 characters a client reads.
