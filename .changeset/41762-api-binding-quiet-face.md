---
'@objectstack/spec': minor
'@object-ui/react': minor
'@object-ui/core': minor
---

Clause-②: yes (widening)
Metadata-protocol: added

A page element's API binding may declare `face: 'quiet'`. While the read is in flight, and when the binding is refused or the read fails, the element draws an inline muted dash (—) in its own place instead of the loading block and the red error panel. The failure is not dropped: the dash carries it as its hover title and as screen-reader text, in the page's language. Omit `face` (or write `face: 'panel'`) and nothing changes. The dash is drawn before `visibleWhen` is decided, like the panels, because that predicate may read `data`.

```ts
dataSource: { provider: 'api', read: { url: '/api/v1/cloud/home' }, path: 'data.seats', face: 'quiet' }
```

A console `stat` with a quiet binding keeps its label and hint and draws only its value as the dash, so a stat can bind its value without the placeholder replacing its copy. A label or hint that holds a `${…}` hole is left out until the binding answers, and stays out on a refused binding or a failed read, which never answers. Every other block is replaced by the dash.

For renderer authors: a registration may declare `drawsQuietFace: true` (`RegistryComponentMeta`, `@object-ui/core`). `SchemaRenderer` then draws that block in a quiet binding's loading, refused and failed states instead of the dash, unevaluated, in the node's own frame (its scoped class and `responsiveStyles`, aria props, `data-obj-*`, `data-testid` and error boundary), and hands it `elementApiPending: { state, message, face }`, where `face` is the dash to draw in place of its bound figure; the prop's type is `ElementApiPending`, exported from `@object-ui/react`. The panel face is unchanged for every block.

A navigation entry's `dataSource` takes the same binding without `face`: an entry is hidden until its read answers and draws no face, so the key is refused there.
