---
'create-objectstack': patch
---

feat(create-objectstack): the blank template's help articles are a knowledge source, served only where an embedder is configured

Clause-②: no
Metadata-protocol: none

Who sees it: a developer who scaffolds a project with `npm create objectstack`.

- **New file `src/knowledge/articles.knowledge-source.ts`**, listed in `knowledgeSources` in `objectstack.config.ts`. It indexes the body of each published help article, one passage per `##` section, with the article's category kept beside each passage. Drafts are not indexed. It names no store, so the deployment's own store holds the index, and the stack does not add `requires: ['knowledge']`.
- **With no embedder configured** (a fresh project, `pnpm dev`, `pnpm test`) the source is held: nothing is indexed or sent anywhere, and AI clients connected to the app's MCP server are offered no `search_knowledge` tool.
- **To enable search on a self-hosted deployment**, save an embedder provider in Settings under AI, Embedder, and restart the server. The body of every published article is then sent to that provider. The README's "Search the help articles" section says how.
- `starter.test.ts` gains two cases: with no embedder the boot prints no warning about knowledge and MCP lists no `search_knowledge`; with a small test embedder each published section is found by search.
- To remove the help articles, also delete `src/knowledge/articles.knowledge-source.ts` and its `knowledgeSources` entry; the README's removal steps say so.
