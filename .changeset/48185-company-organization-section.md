---
'@object-ui/console': patch
'@object-ui/i18n': patch
'@objectstack/service-settings': patch
'@objectstack/platform-objects': patch
---

feat(setup): Company Information shows the organization, and its owners and admins rename it there

Clause-②: yes (widening)
Metadata-protocol: none

- Setup → Company Settings → Company Information opens with an **Organization** section: the organization's name, its identifier and its logo. Owners and admins of the organization have **Rename Organization** there, which changes the name and the logo. It is the action that the organization's record page has, with the same dialog and the same rule for who sees it. Someone who may save the page and is not an owner or admin sees the section without the button.
- A rename takes effect at once. What was typed on the page and not saved stays there. While no legal name is saved, the field shows the new name.
- One line of help tells each of the three names from the others: the organization's name, the legal name and Branding's product name. The help of the product name now points at Company Information.
- The help of the organization's Name no longer says that the rename is at the top of the record.
- `@object-ui/i18n` gains the group `companyOrganization` in the `settings-pages` namespace, in every console language: `title`, `nameHelp`, `logoHelp` and `noLogo`.
