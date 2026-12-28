---
'@object-ui/app-shell': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/react': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(ui): while an app is in Design mode a chat on a page sends no message, a picked file is not uploaded, and the inbox, the approvals inbox and component pages write nothing

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who tried a chat block on an app's page in Design mode really sent the message to the assistant, a file picked in an open form was uploaded at once, opening a notification or pressing Mark all read in the inbox marked it read, an app's own form page saved its record, and the approvals inbox and an app's component pages, such as its AI inquiry page or Public Forms, still approved, asked and saved for real. In Design mode a chat block now says that messages are not sent there and cannot be typed in; a file field says why it does not upload; a form page says why it does not save; a notification opens and stays unread; and a component page, the approvals inbox, the notification and cloud connection blocks and the part of the connect-an-agent block that creates an API key are shown under one sentence and cannot be pressed.

Outside Design mode everything works as before, and Studio previews are unchanged. The assistant's panel beside the page works in the mode as it does outside it. Dashboards and reports wrote nothing in Design mode and are not touched.

For a block of its own that writes with its own request: `@object-ui/react` now exports `useAppDesignMode()`, which is true on a page of an app in Design mode, as `usePreviewMode()` is in a preview.
