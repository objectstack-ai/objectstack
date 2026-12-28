---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule that names a day follows a change of the organization's time zone

Clause-②: no
Metadata-protocol: none

A sharing rule whose criteria bound a field by a day (`starts_at < 2031-03-10`, or a macro such as `{today}`) reads that day in the time zone of the record's organization. When the organization changed its time zone, the shares the rule had already written stayed on the old day: a rule created in Setup was corrected by the next restart, and a rule packaged with an app only when someone evaluated it. A record within a day of the bound could stay shared with a person who should no longer see it, or stay hidden from one who should.

Saving another time zone now evaluates those rules again, in that organization, while the server runs. It happens in the background, so the save does not wait: what packaged rules no longer share is withdrawn first. On a large rule it can take some minutes. If the server stops before it is done, the next start finishes it. Rules that name no day are not evaluated.
