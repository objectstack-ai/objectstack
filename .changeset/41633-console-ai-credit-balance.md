---
'@object-ui/app-shell': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
---

feat(console): the chat shows the AI credit balance, and its AI limit notices speak credits

Clause-②: no
Metadata-protocol: none

Once an environment's hosted AI runs on credits, `GET /api/v1/ai/usage` carries the organization's credit balance beside the pool. The console now reads it:

- The chat's 「···」 menu shows the balance, this month's use, the purchased credits left and the date of the next monthly grant, in place of the pool's percentage. At 0 it shows the server's sentence and the one button the plan calls for: top up on a paid plan, upgrade on Free, none on the Developer Edition. An environment that serves no credits (self-hosted, no credit ledger, an older backend) shows the percentage as before.
- The composer's notice for a refused send reads the server's sentence and button label in the console's language (English, Chinese, Japanese and Spanish are written by the server), and its titles and buttons say credits.
- An answer whose turn ended because the credits ran out (turn end reason `credit_exhausted`) gets a fixed notice above the composer, with the button the balance calls for. `ChatbotEnhanced` takes `creditAction` and `creditActionLabel` for it.

No token count and no model name is shown. The two paid-plan tiers (personal share and team pool) are no longer read or drawn, since the server stopped sending them. No metadata changed. Nothing to migrate.
