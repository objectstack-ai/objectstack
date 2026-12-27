---
"@objectstack/scenarios": patch
---

Clause-②: no
Metadata-protocol: none

The scenario scorer reads a Chinese "there is no such object" as a decline. Where a persona may not see an object, "There is no account object" already counted as declining, but `没有客户这个对象。` did not, because the scorer knew the object only by the card's English names, and `没有 account 这个对象。` did not, because it allowed no space around the name. It now also reads the labels the build under test gives its objects, under the rules a citation follows, and allows a space around the name in Chinese. `没有客户表示不满` and `客户不存在重复记录` report on the rows and stay no decline, and a reply that goes on to give the count is still a leak. A run recorded before this version whose grade changes has to be scored again before the gallery export takes it.
