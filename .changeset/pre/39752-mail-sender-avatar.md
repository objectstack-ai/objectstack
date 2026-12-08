---
'@objectstack/service-messaging': patch
'@objectstack/plugin-email': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-audit': patch
'@objectstack/lint': patch
'@objectstack/service-settings': patch
---

feat(messaging): a notification mail carries the sender's picture inline; an html-only mail gets a text part

Clause-②: yes (widening) — widened: `EmailSenderSurface.send` input gains `attachments`, `EmailChannelOptions` gains `getStorage` and `showSenderAvatarToOutsideRecipients`
Metadata-protocol: none

Who sees it: every recipient of a notification mail whose notice names the person who acted (an approval, a mention, a reply), and every recipient of an html-only mail.

- **The sender's picture.** A notification template's html body may place `{{ sender_avatar }}`. The email channel then attaches the acting person's stored profile picture to the message as an inline part and the hole renders an image that references it. Only a PNG, JPEG or GIF of at most 64 KiB, uploaded by that person to this platform's own storage, is attached; anything else (no picture, a picture held as an outside address, a larger file) leaves the hole empty, never a broken image. Outside addresses are never fetched, and the stored file stays private: no public address and no signed link is made.
- **Outside recipients.** A recipient outside the notification's organization (a typed address, or a user who is not a member) gets the mail without the picture unless the new Mail Delivery setting "Show the sender's picture to outside recipients" is on. It is off by default.
- **Where the hole may sit.** `sender_avatar` is the one platform-built picture hole. A notification template is accepted with it only in the text of an ordinary element, and refused on save, naming it, anywhere else (an attribute value, a title, a textarea). The email-template authoring rule refuses it in the same places. The template preview renders it empty.
- **The built-in approval and mention mails** are now html: the picture first, then the body with its line breaks kept, then the link as plain text. A built-in template whose html the save-time check would refuse is now refused when it is registered.
- **Text part.** A mail sent with html and no text now gets a plain-text part derived from the html, stored with the sent mail, so a queued or recovered delivery sends the same text. A text the caller gives is sent as given.
- **Resend.** An inline part now keeps its content id on Resend, so the image shows instead of arriving as an attachment beside a broken image.
