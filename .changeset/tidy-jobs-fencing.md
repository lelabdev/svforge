---
'@svforge/jobs': patch
svforge: patch
---
Fence job worker writes by attempt, run bounded batches concurrently without abandoning in-flight work after a write failure, and fail abandoned jobs after their final lease expires.
