---
'@objectstack/mcp': patch
'@objectstack/runtime': patch
---

feat(mcp): a `search_package_docs` answer with no hit lists the manual pages the caller may read, so the agent can pick one by its title

Clause-②: yes (widening)
Metadata-protocol: none

The manual search matches words, not meanings: a user's paraphrase of a word the manual uses ("潜在客户" for a manual that says "线索") found nothing, and the agent then said the manuals do not cover it. Now an answer with no hit also carries two optional members:

- `contents`: the pages this connection may read, within `package` when it was sent, each as the address a hit carries (`name` and `title`; `package`, `book` and `url` where the page has a package), with no excerpt. The order is the Console's: manuals in display order (authored ones first, then each package's implicit manual), and each manual's pages in the order its tree lists them. Titles and manual names are in the request's locale, as `read_package_doc` serves them.
- `contentsTruncated`: `true` when more readable pages exist than the 50 `contents` lists (`PACKAGE_DOC_CONTENTS_MAX_ENTRIES`); send `package` to narrow.

The list is built from the same docs-audience read the search uses (ADR-0046 §6.7), so a page the caller cannot read adds no entry, no count and no flag. An answer with a hit is unchanged and carries neither member. The tool's description and the server's `initialize` answer-order rule (`packageDocAnswerRule`) now say to read the page whose title fits the question, and only when none fits to say the manuals do not cover it. No embedder is used and no manual text leaves the deployment.

For a host implementing `McpDataBridge.searchPackageDocs` itself: the tool layer now passes `{ maxResults, maxContents }`; a member that ignores `maxContents` keeps working and answers no `contents`. The runtime's own member caps `contents` at the same 50 when a caller sends no `maxContents`, so the list is never uncapped.
