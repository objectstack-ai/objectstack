---
'@object-ui/app-shell': patch
---

feat(ui): every member sees an "AI has stopped" banner when the organization's AI credits run out

Clause-②: no
Metadata-protocol: none

When an organization's AI credits are used up, the console shows a banner on every page. An administrator reads how to continue, with one button that opens the top-up checkout or the upgrade page in a new tab. Any other member who has AI reads when it comes back and whom to ask. The server sends the banner as `credits.banner` on `GET /api/v1/ai/usage`, already worded for the reader in English, Chinese, Japanese and Spanish. The console draws it and decides nothing. A server that does not send it shows nothing, as before.

The banner, the chat menu and the usage indicator now share one reading of that endpoint, so opening the chat right after a page load no longer asks for it again. A runtime with no AI gets no new request.
