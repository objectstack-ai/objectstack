---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

fix(studio): the documentation and book pages read in the author's language, and an agent's write-back rows do too

Clause-②: yes (widening)
Metadata-protocol: none

- `doc` and `book` now have declared forms (`docForm`, `bookForm`, in `METADATA_FORM_REGISTRY`), so Studio draws them with sections, plain help and words in all eleven languages instead of the English texts of their schemas.
- An agent's write-back and web search rows are translated in every language. The help of the trigger's condition says that a new record has no `previous`.
- In Chinese, a job's and a hook's `handler` has one name on the form and in the preview.
- A list drawn as tags that holds an object, such as a book page with its own title, is shown whole as JSON or rows. An emptied page list leaves its group, so the group's name pattern counts again.
- An empty choice prompts in the reader's language, on the datasource page too.
- A stored job that still names a `handler` can be turned into an import on its page: clearing the handler brings the import back. A job's organization now sits under Basics, so a job with code no longer shows a section about importing.
