---
"svforge": major
"@svforge/addon-kit": major
"@svforge/blog": major
"@svforge/audit": major
"@svforge/chat": major
"@svforge/dnd": major
"@svforge/email": major
"@svforge/graph": major
"@svforge/jobs": major
"@svforge/mcp": major
"@svforge/notifications": major
"@svforge/oauth": major
"@svforge/realtime": major
"@svforge/tiptap": major
"@svforge/ui_toast": major
"@svforge/uploads": major
---

Target the latest mutually compatible stable Svelte 5, SvelteKit 3, Skeleton 5, and `sv` stack. Remove obsolete Kit 2/Svelte 4/Skeleton pre-v5 compatibility paths; unsupported Kit 2 projects now fail closed rather than having framework dependencies silently rewritten. Add-on installation and recipe upgrades validate the declared Kit/Svelte/Skeleton majors before writing; obsolete markerless patch guards and the deprecated `enrichManifest` API were removed. Existing projects can remain on their published SVForge version; upstream migration remains the official `sv` CLI's responsibility.
