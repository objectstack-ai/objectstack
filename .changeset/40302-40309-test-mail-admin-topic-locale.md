---
'@objectstack/plugin-email': patch
'@objectstack/service-messaging': patch
'@objectstack/service-settings': patch
---

fix: the Setup test email and the administrator-message notification topic speak the reader's language

Clause-②: no
Metadata-protocol: none

- `plugin-email`: "Send test email" sent the subject `ObjectStack mail test` and an English body in every deployment. The mail is now written in the caller's display language (the same one the test's toast already uses, 11 languages) and names the brand it goes out under (the form's From name, else the Branding product name, else the deployment's name) instead of a fixed "ObjectStack" (#40302). With no provider chosen (the page's Provider select is empty and only the manifest default `smtp` answers), the test now asks for a provider first instead of an SMTP host.
- `service-messaging`: the `org.announcement` topic (messages an administrator sends from Setup) was registered with English fallbacks only, so the notification settings page showed "Message from an administrator" in every language. Its name and description are now keyed into the package's catalog in all 11 shipped languages (#40309).
- `service-settings`: the zh-CN Setup › Email page copy uses full-width punctuation.
