---
'@object-ui/plugin-chatbot': patch
---

fix(plugin-chatbot): a refused chat attachment names pictures in words

Clause-②: no
Metadata-protocol: none

- When the chat composer refuses a file for its type, the list of accepted kinds says "images" where it printed the pattern `image/*`, in every shipped language. It is the word the picture and file fields use. File endings and other patterns are shown as the host declares them.
- What the chat accepts and refuses is unchanged.
