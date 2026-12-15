---
'@object-ui/console': patch
'@objectstack/service-settings': patch
---

fix(console): the owner the first-run wizard creates lands in Setup; the timezone help no longer names the hidden organization field

Clause-②: no
Metadata-protocol: none

- The first-run wizard (`/setup` on a deployment with no owner yet) used to send the new owner to `/`, where the landing order opened a product app or the workbench. It now opens Setup, the first thing an administrator of a brand-new instance needs. Every other sign-in keeps the landing order.
- Settings → Localization → Default timezone: the help no longer says the Organization record's Timezone field does not change it. That field is hidden from every form, so the sentence named something the administrator cannot see. All eleven languages.
