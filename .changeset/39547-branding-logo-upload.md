---
'@object-ui/console': patch
'@object-ui/i18n': patch
---

feat(console): upload the Branding logo instead of typing its address

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an administrator holding `setup.write` on Setup → Branding (objectstack-ai/objectstack#39547).

- **An 「Upload image」 control under the Logo URL row.** It takes a PNG, JPG, WebP or SVG of at most 1 MB, judged by the file name's extension and by the file's content, the two agreeing; any other pick is refused on the row before anything is uploaded. An accepted image is uploaded through the console's storage upload, and the stored file's path (`/api/v1/storage/files/ID`) goes into the row as an unsaved change; Save writes it to `branding.logo_url`, and the sign-in page then shows it through the anonymous logo address. When the server refuses the save (a file another person uploaded, one from another organization, or one the logo address would not serve), its sentence shows on the row, as any refused setting does. Typing an address still works. Without `setup.write` no control is drawn; on a row the environment pins it is disabled.
- `@object-ui/i18n`: `console.settingsView.logo*` in every pack.
