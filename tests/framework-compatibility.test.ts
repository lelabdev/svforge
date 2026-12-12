import { describe, expect, it } from 'vitest';
import { frameworkCompatibilityIssue } from '../packages/addon-kit/src/framework';

describe('framework support gate (#765)', () => {
	it.each([
		['Kit 2 caret', '^2.70.0', '@sveltejs/kit'],
		['Kit comparator', '>=2.70.0 <3.0.0', '@sveltejs/kit'],
		['Kit exact', '=2.70.0', '@sveltejs/kit'],
		['Kit union', '^2.70.0 || ^3.5.0', '@sveltejs/kit'],
		['Kit future', '^4.0.0', '@sveltejs/kit'],
		['Svelte 4', '^4.2.0', 'svelte'],
		['Svelte union', '^4.2.0 || ^5.60.0', 'svelte'],
		['Skeleton 4', '^4.15.0', '@skeletonlabs/skeleton'],
		['Skeleton union', '^4.15.0 || ^5.0.7', '@skeletonlabs/skeleton']
	])('rejects %s without rewriting project ranges', (_label, unsupportedRange, packageName) => {
		const versions = {
			'@sveltejs/kit': '^3.5.2',
			svelte: '^5.60.2',
			'@skeletonlabs/skeleton': '^5.0.7',
			'@skeletonlabs/skeleton-svelte': '^5.0.7',
			[packageName]: unsupportedRange
		};
		const issue = frameworkCompatibilityIssue(versions);
		expect(issue).toContain(packageName);
		expect(versions[packageName as keyof typeof versions]).toBe(unsupportedRange);
	});

	it('accepts current-major comparator ranges and omits optional Skeleton declarations for fresh scaffolds', () => {
		expect(frameworkCompatibilityIssue({
			'@sveltejs/kit': '>=3.5.0 <4',
			svelte: '>=5.60.0 <6'
		})).toBeUndefined();
	});

	it('rejects missing or invalid required framework declarations', () => {
		expect(frameworkCompatibilityIssue({ svelte: '^5.60.2' })).toMatch(/Cannot determine @sveltejs\/kit/);
		expect(frameworkCompatibilityIssue({ '@sveltejs/kit': 'not-a-range', svelte: '^5.60.2' })).toMatch(/Unsupported @sveltejs\/kit/);
	});
});
