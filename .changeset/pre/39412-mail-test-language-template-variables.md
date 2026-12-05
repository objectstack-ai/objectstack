---
'@objectstack/plugin-email': patch
'@objectstack/service-messaging': patch
'@object-ui/console': patch
---

fix(plugin-email, service-messaging, console): Send test email refuses in the reader's language, Discard restores a settings select, and the notification template form names its variables

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator on Setup → Email (and any settings page with a choice list), and one writing a notification template in Setup → Notification Templates.

- **Send test email answers in the console's language when it refuses before sending.** A form with no SMTP host, a provider this server cannot deliver with, an API provider with no key, a transport that cannot be built, and the three recipient refusals (nobody signed in, an account with no address, an account that cannot be read) used to answer in English whatever the console's language. They now follow the language the request carries, as the answers after a send already did, in the same eleven languages. With no language they keep their English words. A provider's own error text is still passed through as the provider wrote it.
- **The Subject and Body help on a notification template names the variables.** It used to name only `{{ payload.x }}`. It now names `{{ title }}` and `{{ body }}` (the notification's own title and text), `{{ topic }}`, and `{{ payload.<key> }}` for any other value the topic sends, in every shipped language. No stored template changes and nothing new is refused.
- **Discard puts a settings choice list back with the fields that depend on it.** On Setup → Email, choosing SMTP and pressing Discard hid the SMTP fields while the Provider list still read SMTP. A choice list or radio group whose value goes back to unset now shows nothing chosen again, so the list and the fields below it agree. A saved value is shown as before.
