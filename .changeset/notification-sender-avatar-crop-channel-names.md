---
'@object-ui/console': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/service-settings': patch
---

feat(console): a profile picture is cropped to a small square before upload, and notification channels are named in the reader's language

Clause-②: no
Metadata-protocol: none

Who sees it: every signed-in person on their profile page and their notification settings page, and administrators writing a notification template.

- **Profile picture.** Picking a photo no longer uploads it as it is. A crop dialog opens with a square box the person drags into place; the picture is then shrunk in the browser to at most 256 × 256 px and stored as JPEG. A stored avatar is now a few kilobytes, small enough for a notification mail to carry the sender's picture inline (a mail leaves out a picture over 64 KiB). Pictures stored before this stay as they are until they are replaced. Cancelling the crop changes nothing.
- **The crop dialog speaks the reader's language.** Its title, help line, size and rotation readouts and buttons were English literals; every locale pack now carries them. An image field's own crop is unchanged otherwise: the dialog keeps a square box and a size cap only when asked. On a phone its Cancel and Apply buttons now sit on one row above the rotate button instead of crowding into it.
- **Notification settings.** The channel columns read 站内 / 邮件 / 短信 / 推送 (and their equivalents in every locale) instead of `inbox` / `email` / `sms` / `push`; a channel no pack names keeps its id. A channel the deployment has not set up now draws its switches off as well as disabled, next to the existing 「未配置」 note: nothing is sent there, whatever the stored preference says. The source word beside each switch (默认 / Default …) no longer breaks one character per line in a narrow column.
- **Notification template and preference forms.** The channel picker names each channel the same way, its id beside the name; the value saved is still the id.
- **Outside-recipient avatar setting.** Its help no longer says members "always" see the sender's picture: they see it whenever there is one.
