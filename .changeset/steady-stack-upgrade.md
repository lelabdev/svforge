---
"@svforge/audit": patch
"@svforge/blog": patch
"@svforge/chat": patch
"@svforge/dnd": patch
"@svforge/email": patch
"@svforge/graph": patch
"@svforge/jobs": patch
"@svforge/notifications": patch
"@svforge/oauth": patch
"@svforge/realtime": patch
"@svforge/tiptap": patch
"@svforge/ui_toast": patch
"@svforge/uploads": patch
"svforge": patch
---

Refresh generated project dependencies and certify the latest compatible SvelteKit stack; align add-on CLI peer ranges with the reviewed `sv@1.7.1` baseline. New Kit 3 blog installs use MDsveX 1. Existing `mdsvex` declarations remain unchanged; Blog adds the `.md` extension to an existing MDsveX Vite plugin while preserving its `.svx` support and other options. Major-version migration is explicit.
