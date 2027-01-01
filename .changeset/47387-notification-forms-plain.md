---
'@objectstack/service-messaging': patch
'@objectstack/plugin-email': patch
'@objectstack/plugin-hono-server': patch
'@object-ui/i18n': patch
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
'@object-ui/console': patch
---

fix(messaging): notification templates and quiet hours start from the organization's language and time zone

Clause-②: yes
Metadata-protocol: none

- A new notification template opens in the organization's language (Setup → Localization, else the app's `i18n.defaultLocale`) instead of always in English. A template saved with no language, from the form or through the API, is stored in that language too. Templates already saved keep the language they have.
- New quiet hours open on the organization's time zone and save it. Quiet hours already saved with no zone are still read as UTC.
- The help on the notification template and notification preference forms no longer shows placeholders, JSON, machine names or `false`, in all 11 languages.
- With no mail provider set up, the banner on Setup → Email says what the "Send test email" button does: it uses the provider chosen below and sends nothing while none is chosen. It used to say test mail was logged.
- `GET /auth/me/localization` also answers `organizationLocale`, the organization's own language beside the caller's `locale`, or `null` when none is known. `useLocalization().organizationLocale` reads it.
- In a create form, any required text field with `widget: 'locale-tag'` and no `defaultValue` opens on that language.
