---
'@object-ui/app-shell': patch
---

fix(console): a record discussion shows every comment reaction, not only the deployment's first page of them

Clause-②: no
Metadata-protocol: none

On a deployment with a data page size (`OS_DATA_DEFAULT_PAGE_SIZE` / `OS_DATA_MAX_PAGE_SIZE`), the reactions of a record's comments are now read past their first page: while a reaction read answers `hasMore`, the next page is read, each the size of the first, as the comment read already does. Where the discussion is read by the console itself (the record page without its page payload, the list page's comments column and the phone comments page), every reaction shows. A later page refused with a `400` (the deployment's row budget) ends the paging and the reactions read are shown; a later page that fails or is refused otherwise leaves the comments shown without reactions, as a failed first page does.

Both discussion reads now order by `created_at` and then `id`, so rows that share a timestamp neither repeat nor go missing at a page boundary, and stop after 100 pages with a console warning when a server keeps answering `hasMore`.
