---
'@object-ui/data-objectstack': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

perf(console): a record opened after a pause is read ahead of the app bundle's and the agent catalog's refresh

Opening a record after more than five minutes away used to send the app bundle's revalidation and the AI agent catalog's refresh beside the record's page read, and a bundled metadata read waited for that revalidation. On a server whose store answers one statement at a time, the record's read queued behind both.

Now a bundled read past the bundle's lifetime answers from the bundle held and revalidates it in the background, and that revalidation leaves once the record page reads on the wire have answered. The console's agent catalog does the same past its own lifetime. A metadata write still makes the next bundled read ask and wait, as before. The adapter gains `recordPagesAnswered()`, and `useAgents` gains an optional `refreshAfter`.

Clause-②: yes (widening): `ObjectStackAdapter.recordPagesAnswered()`, `UseAgentsOptions.refreshAfter`
Metadata-protocol: none
