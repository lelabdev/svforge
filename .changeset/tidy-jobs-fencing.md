---
'@svforge/jobs': patch
---
Fence job worker writes by attempt, fail abandoned jobs after their final lease, and renew serial batch reservations before execution.
