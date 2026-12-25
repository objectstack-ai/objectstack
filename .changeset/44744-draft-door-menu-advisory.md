---
'@objectstack/runtime': patch
---

feat(runtime): the draft door says when nothing opens a draft from a menu

Clause-②: yes (widening)
Metadata-protocol: none

`save_metadata_draft` and `list_drafts` answer a new optional top-level key, `menuAdvisory`, when a drafted object, page, dashboard or report opens from no menu because its package holds no `app` item. An assistant that builds an app part way reads it while it still works; before, the person published objects and found nothing new in the menu.

- It has the form of `specVersionAdvisory`: a sentence, present only when there is something to say, beside the verdict. It refuses nothing and does not change `verdict.publishable`. `list_drafts` says it once for each package.
- An `app` item counts published or as a draft, and so does an entry another package's app holds or is given through `navigationContributions`. A customization pair (`<base>.custom`) is never asked about, nor is an item no menu opens: a flow, a permission set, a translation, a detail object, an object's record page.
- An app list that cannot be read, or that the caller may not read, says nothing. The save stands either way.

A save of such an item reads the app list once, at most four statements; other saves read nothing. The in-process authoring registry (`createInProcessAuthoringRegistry`) serves the same replies. A caller that reads only the keys it knows needs no change.
