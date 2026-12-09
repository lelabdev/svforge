---
'@svforge/realtime': patch
svforge: patch
---

Track each realtime handler registration independently so duplicate callbacks and stale disposers cannot desynchronize channel subscriptions.
