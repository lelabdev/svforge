<script lang="ts">
import { Badge } from '#lib/components/svforge/primitives/index.js';
import { getLocale, localizeHref } from '#lib/paraglide/runtime.js';
import { formatPostDate } from '#lib/utils/post-date.js';
import * as m from '#lib/paraglide/messages.js';
let { data } = $props();
</script>

<svelte:head><title>{m.blog_title()}</title></svelte:head>

<main class="max-w-7xl mx-auto px-4 py-8">
<h1 class="h1 mb-8">{m.blog_title()}</h1>
<div class="grid grid-cols-1 md:grid-cols-2 gap-6">
{#each data.posts as post (post.slug)}
<a
	href={localizeHref(`/blog/${post.slug}`)}
	class="card preset-filled-surface-50-950 shadow-lg p-4 block h-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-700-300"
>
<h2 class="h3 mb-2">{post.title}</h2>
<p class="text-surface-700-300 mb-4">{post.excerpt}</p>
<div class="flex gap-2">
{#each post.tags as tag}
<Badge variant="tonal">{tag}</Badge>
{/each}
</div>
<p class="text-sm text-surface-700-300 mt-4">{formatPostDate(post.date, getLocale())}</p>
</a>
{/each}
</div>
</main>
