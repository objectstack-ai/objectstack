---
'@objectstack/spec': minor
'@object-ui/react': minor
---

Clause-②: yes (widening)
Metadata-protocol: added

A page element's API binding may declare `face: 'quiet'`. While the read is in flight, and when the binding is refused or the read fails, the element draws an inline muted dash (—) in its own place instead of the loading block and the red error panel. The failure is not dropped: the dash carries it as its hover title and as screen-reader text, in the page's language. Omit `face` (or write `face: 'panel'`) and nothing changes. The dash is drawn before `visibleWhen` is decided, like the panels, because that predicate may read `data`.

```ts
dataSource: { provider: 'api', read: { url: '/api/v1/cloud/home' }, path: 'data.seats', face: 'quiet' }
```

A navigation entry's `dataSource` takes the same binding by reference and draws no face for it, so `face` changes nothing there.
