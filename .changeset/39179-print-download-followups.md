---
'@objectstack/service-print': patch
'@object-ui/app-shell': patch
---

fix(service-print, console): a print's `app` with a lone surrogate is refused 400, and a saved file's name is read as RFC 6266 parameters

Clause-②: no
Metadata-protocol: none

- **Print: an `app` that is not well-formed text is refused `VALIDATION_ERROR` / 400.** `printRecordToPdf` (and so `POST /api/v1/print/records`) now refuses a request whose `app` holds a lone UTF-16 surrogate when it validates the request, before the record is read or anything is minted. It used to answer `500 INTERNAL_ERROR`, because building the print page's URL threw. `VALIDATION_ERROR` / 400 is the code this door already answers for a `filename` with a lone surrogate. Any other `app` prints as before.
- **Console: a downloaded file's name is read as RFC 6266 parameters.** When an action's answer is a file, the console reads the file name from `Content-Disposition` respecting quoted strings. A quoted `filename` whose own text holds `; filename*=` now names that text. Before, it was read as a second parameter: a print requested as `报价; filename*=UTF-8''evil.exe; y.pdf` was saved as `evil.exe`. A real `filename*` parameter still wins over `filename`.
- **Docs:** the print page guide has a `defineAction` sample for a print action again. It also says that MCP `run_action` and the host door `dispatchAction` both answer such an action `502`, and it names the two console roads that do not save the file under its name yet: an api click the record page fetches itself, and a console served from another origin than the API.
