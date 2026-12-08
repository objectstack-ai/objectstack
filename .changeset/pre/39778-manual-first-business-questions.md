---
'@objectstack/mcp': patch
---

fix(mcp): the manual-first rule now reaches questions phrased as general business advice

Clause-②: no
Metadata-protocol: none

Who sees it: an AI agent connected over MCP to an environment whose apps ship manuals. The server's `initialize` answer-order rule (`packageDocAnswerRule`) now opens with what counts as a question about the installed apps: one about the apps, or about how work is done (customers, sales, approvals, collections, projects, tickets, budgets, who does what, what happens when), even when it is asked as general advice. The `search_package_docs` description's lead sentence carries the same words, for clients that drop server instructions or that find a deferred tool by its description. Eval-run #38830 measured an agent that answered such questions ("how do I chase a late payment") from general knowledge with no tool call, although the rule was in the instructions it received. Nothing else changes: the same tools register under the same grants, their arguments and answers are unchanged, and a host that composes its own `initialize` text from the exported `packageDocAnswerRule` picks up the new opening as it is. The longest default `initialize` text stays under the 4,096 characters a client reads.
