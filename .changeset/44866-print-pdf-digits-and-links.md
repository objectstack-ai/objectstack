---
'@object-ui/components': patch
---

fix(ui): a PDF saved from a print page holds the digits it shows and no link into the console

Clause-②: no
Metadata-protocol: none

Two things nobody sees on the paper, but whoever receives the PDF of a page with `print` does:

- **Digits.** The numbers of a table and its total could not be copied, searched for or read by a program: figures of equal width are stored under private codes of the font. A print page leaves them out. The numbers stay aligned to the right.
- **Links.** The name of a customer or another linked record printed as plain text, but the file still held a link with the address of the server and the ids of both records. It holds none now. A website, a mail address and a link the author wrote into the page stay links.

The page on the screen is unchanged.
