---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

fix(plugin-chatbot,app-shell): the AI chat composer takes images and spreadsheets only

Clause-②: no
Metadata-protocol: none

The composer's default accept list offered PDF and Word files. A PDF was uploaded and sent to the model as a file part, which failed the whole turn on OpenAI-compatible providers that refuse an inline PDF (objectstack-ai/cloud#5428); a Word file was never read at all. The default list is now `image/*,.txt,.csv,.tsv,.xlsx,.xlsm`: images are uploaded as before, spreadsheets are parsed in the page as before, and a PDF, Word or any other file picked, pasted or dropped is refused with the composer's notice. The console's upload no longer takes a PDF either, so a host with its own accept list cannot send one.
