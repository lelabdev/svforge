<script lang="ts">
	import './layout.css';
	import * as m from '#lib/paraglide/messages.js';
	import { Navbar } from '#lib/components/svforge/layout/index.js';
	import { Footer } from '#lib/components/svforge/layout/index.js';

	let { children } = $props();
</script>

<Navbar links={import.meta.env.VITE_SVFORGE_EXCLUDE_SHOWCASE === 'true' ? [] : [{ href: '/showcase', label: m.nav_components() }]} />

{@render children()}

<Footer links={import.meta.env.VITE_SVFORGE_EXCLUDE_SHOWCASE === 'true' ? [] : [{ href: '/showcase', label: m.nav_components() }]} />
