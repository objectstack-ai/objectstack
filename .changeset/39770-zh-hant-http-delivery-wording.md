---
'@objectstack/plugin-webhooks': patch
'@objectstack/service-messaging': patch
---

fix(i18n): zh-Hant calls an HTTP delivery 傳送, as its record title 「HTTP 傳送」 does

Clause-②: no
Metadata-protocol: none

In Traditional Chinese, the webhook page's related list is now 「最近傳送」 (was 「最近投遞」), and the help texts of the webhook's URL, extra headers and signing secret, and of the HTTP delivery's event and status, say 傳送 where they said 投遞. Wording only; no key, value or behaviour changes. The notification-delivery texts of service-messaging are not changed.
