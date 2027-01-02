---
"@objectstack/cli": patch
---

fix(cli): a push asks for `--allow-data-loss` while deleted records of an object can still be restored

Clause-②: no
Metadata-protocol: none

`os push` and `os sync` change or delete an object without `--allow-data-loss` when it holds no record. Three cases were taken for that, and now ask for the flag:

- Lines that were deleted with their document. They are in the recycle bin as a part of the document's entry, so the bin of the line's own object is empty. Before this change a push could drop a field of them, or the whole object, and a restored document came back with damaged lines or could not be restored.
- A first record that somebody adds while the push runs, or while it waits for an answer on a terminal. The push now looks again right before it publishes and right before it deletes an object.
- A draft of a push that was cut off, which the next push takes over. What its object loses is now judged again.

Where the command cannot see every record that can be restored, as on a server that keeps several organizations apart, it asks for the flag too.
