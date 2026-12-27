---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

feat(console): the loading screen says the environment is waking up, and its connection errors are translated

Clause-②: yes (widening)
Metadata-protocol: none

- When the loading screen with the logo has been up 5 s and no boot step has landed, one muted line appears under the progress bar: "Waking up your environment — the first open can take about half a minute…". It stays until the page draws. A boot that moves within 5 s never shows it.
- The frame drawn before the application code arrives shows the same line when this browser last opened the console in English or Simplified Chinese; otherwise it stays silent until the application draws the line in the reader's language.
- The sentences under "Cannot connect to server" (how long the console waited, a refused request, an answer that could not be read) are now in the reader's language. They were English everywhere.
- New language-pack keys, in all 11 packs: `console.wakingEnvironment`, `console.error.notAnswering`, `console.error.notAnsweringStatus`, `console.error.refusedStatus`, `console.error.unreadable`.
