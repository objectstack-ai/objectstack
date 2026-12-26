---
'@objectstack/runtime': patch
---

feat(runtime): the draft door says when nothing opens a draft from a menu

Clause-②: yes (widening)
Metadata-protocol: none

`save_metadata_draft` and `list_drafts` answer a new optional top-level key, `menuAdvisory`, when a drafted object, page, dashboard or report opens from no menu because its package holds no `app` item. An assistant that builds an app part way reads it while it still works; before, the person published objects and found nothing new in the menu.

- It has the form of `specVersionAdvisory`: a sentence, present only when there is something to say, beside the verdict. It refuses nothing and does not change `verdict.publishable`. `list_drafts` says it once for each package.
- The step it names is for what was newly built: an entry in the app that already opens the package's other items, else a new `app` item. It says that a change to a published item needs neither, and `list_drafts` does not speak of such a draft.
- An `app` item counts published or as a draft, and so does an entry another package's app holds or is given through `navigationContributions`, for the item or for another object of the package. A package that is switched off, a code library (`type: 'module'`) and a customization pair (`<base>.custom`) are never asked about, nor is an item no menu opens: a flow, a permission set, a translation, a detail object, an object's record page.
- An app list or a package list that cannot be read says nothing, nor does an app list the caller may not read. The save stands either way.

A save of such an item reads the app list once, and the package list once when it is about to speak; other saves read nothing. The in-process authoring registry (`createInProcessAuthoringRegistry`) serves the same replies. A caller that reads only the keys it knows needs no change.
