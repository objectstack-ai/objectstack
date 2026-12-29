---
'@objectstack/service-storage': patch
'@objectstack/client': patch
'@objectstack/spec': patch
'@object-ui/components': patch
---

feat(service-storage): preview OpenDocument, RTF, slide-show, macro-enabled, template and WPS Office files

Clause-②: yes (widening)
Metadata-protocol: none

A deployment with a preview converter previewed docx, xlsx, pptx, doc, xls and ppt; every other Office file was download only. These now open as a PDF too, with nothing to configure:

- OpenDocument: odt, ods, odp
- Rich text: rtf
- Slide shows: pps, ppsx
- Macro-enabled files: docm, xlsm, pptm, shown as pages only
- Templates: dotx, xltx, potx
- WPS Office: wps, et, dps, with the converter's default output, so the layout can differ from WPS Office

A long xlsm or xltx is cut to the first rows of each sheet, as an xlsx is, and the preview says so. `@object-ui/components`: `fileTypeKind` knows the WPS types, so a wps, et or dps file gets the Word, Excel or PowerPoint icon.
