---
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

fix(fields): a file that finishes uploading in a line no longer changes the other lines

Clause-②: no
Metadata-protocol: none

A file picked in a line of an editable line grid reaches the line when its upload ends, and the person goes on working in the meantime. The file now goes to the line it was picked in, wherever that line stands by then, and every other change stays: text typed in the meantime, a second file, a line removed, or lines read again after someone else saved. If the line is gone, the file is not written anywhere. Before, a line removed during the upload could leave the file on the line below it, or on a new line of its own.

On a record page, a file still uploading when the lines are discarded is discarded with them. When the page or a form with lines moves on to another record during an upload, the lines of the record it left are no longer drawn, and saved, under the new one.
