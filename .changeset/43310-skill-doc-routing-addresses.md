---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui's pages rules name both addresses of a doc, and when a bare link is refused

Clause-②: no
Metadata-protocol: none

The "Routing model" section of `rules/pages.md` called a doc URL single-coordinate and told the author not to design per-app or per-package doc URLs. Under ADR-0048 as amended that is wrong: a bare `/docs/<name>` link opens the doc of the one enabled package that ships the name, and when two or more do the read is refused with `409 RESOURCE_CONFLICT` and the console asks the reader to choose a package, unless the environment has its own doc of that name. `/apps/<packageId>/docs/<name>` opens one package's doc however many ship the name, if the package has an app the reader can open. The section now says so, as `content/docs/ui/doc-pages.mdx` does. The words are paid for in the same file: the "Live instances" note is shortened, the object table leaves the closing Markdown example, and the `metadata` fence paragraph loses an illustrative clause. No rule is dropped and the file's token ceiling is unchanged. Nothing an author can write changes.
