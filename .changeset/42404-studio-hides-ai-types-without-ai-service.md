---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): Studio hides agents, tool records and skills on a deployment with no AI service

Clause-②: yes (widening) — the published `@object-ui/i18n` built-in packs gain the keys `connectAgent.upgrade.text` and `connectAgent.upgrade.link` (developer namespace, all 11 locales) and `engine.aiService.absent.title` and `engine.aiService.absent.body` (studio namespace, en and zh)
Metadata-protocol: none

On a deployment where nothing inside the product runs AI (the open edition, or an Enterprise image without a licence), Studio no longer offers agents, tool records and skills: they leave Studio's menu, its command palette, the type directory and the Studio app's navigation, and an address of one (a bookmark, a typed URL) shows one sentence, "This deployment has no AI service", instead of the list, the form, or its test and background panels. The metadata itself is untouched: it still loads, validates and packages, packages that carry it still install, `/meta` and the MCP draft door write it as before, and an AI assistant connected over MCP still gets the skills as prompts.

The deployment is read once per page load: the discovery document the console already holds answers first (the open edition reports no AI service there), and only where discovery advertises AI does the console send one request under the AI routes, where a `501` says they are not served. A deployment that serves AI, licensed Enterprise or a paid Cloud plan, looks exactly as before, and a person without an AI seat there still sees the entries.

The Connect an AI assistant page gains one line on such a deployment, saying what the paid editions add, with a link to the public page that compares the editions. Its words are in every language of the developer namespace.
