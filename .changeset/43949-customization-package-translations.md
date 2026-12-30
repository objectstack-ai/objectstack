---
'@objectstack/runtime': patch
'@objectstack/cloud-connection': patch
'@objectstack/metadata-protocol': patch
---

fix(runtime,cloud-connection): translations made for an installed app move to another environment with its customization package

Clause-②: no
Metadata-protocol: none

Translations an administrator makes for an installed app are kept in its customization package (`ID.custom`). Its export now carries them under `translations`, one bundle per item, as any package's export does, and no longer names them in `leftOut` with the reason `customization_package`. `POST /api/v1/marketplace/install-local` with that export no longer refuses the body for its `translations`: it writes them as `translation` items of the target environment's customization package.

- **How the items are named.** A bundle carries no item name, so the install writes one item for each thing and language, under the name Studio gives a rename of it: `crm_lead_fields_zh_cn` for the texts of the object `crm_lead` in `zh-CN`. A second install of the same export saves over the same items, so each text is there once.
- **Two items of one language** lose no text of either. Where both give a text for the same place, the one the source environment served wins.
- **What the target already holds.** An item the target's customization package holds under another name is left as it is, as for every other item the export does not carry.

`@objectstack/metadata-protocol` exports `packageTranslationItems`, the conversion the unmanaged install runs, which the customization package's install now runs too.
