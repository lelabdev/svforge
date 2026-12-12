import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';

export default defineConfig({
	plugins: [svelte()],
	resolve: {
		alias: {
			'#lib': resolve('src/lib')
		}
	},
	test: {
		include: ['src/**/*.test.ts'],
		environment: 'node',
		// The dashboard baseline runs against ONE shared PostgreSQL database
		// (credential lifecycle + bootstrap suites). Parallel files would race
		// on each other's user rows — run test files sequentially (#318).
		fileParallelism: false
	}
});
