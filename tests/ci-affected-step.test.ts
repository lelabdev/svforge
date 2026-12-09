import { describe, expect, it } from 'vitest';
import { planCiSteps, renderGithubOutputs } from '../scripts/ci/affected-step.mjs';

const docsScope = {
	global: false,
	mode: 'none',
	docsOnly: true,
	packages: [],
	tests: { mode: 'none', files: [] }
};
const testsScope = {
	global: false,
	mode: 'tests',
	docsOnly: false,
	packages: [],
	tests: { mode: 'selected', files: ['tests/cli-create.test.ts'] }
};
const workspaceScope = {
	global: false,
	mode: 'targeted',
	docsOnly: false,
	packages: [{ name: '@svforge/dnd', dir: 'dnd' }],
	tests: { mode: 'selected', files: ['tests/blog-date.test.ts'] }
};
const fullScope = {
	global: true,
	mode: 'full',
	docsOnly: false,
	packages: [{ name: 'svforge', dir: 'svforge' }],
	tests: { mode: 'all', files: [] }
};

describe('CI scope plan', () => {
	it('runs the complete build and test suite for global changes', () => {
		expect(planCiSteps(fullScope)).toMatchObject({ build: 'all', tests: 'all' });
	});

	it('skips build/tests for documentation or generated-artifact-only changes', () => {
		expect(planCiSteps(docsScope)).toMatchObject({ build: 'none', tests: 'none', reason: expect.stringContaining('documentation') });
	});

	it('builds everything but runs only changed tests for tests-only changes', () => {
		expect(planCiSteps(testsScope)).toMatchObject({ build: 'all', tests: 'selected', testFiles: ['tests/cli-create.test.ts'] });
	});

	it('runs the full build and complete test suite for workspace changes', () => {
		expect(planCiSteps(workspaceScope)).toMatchObject({ build: 'all', tests: 'all', mode: 'full' });
	});

	it('reports no obsolete scoped-build outputs', () => {
		const outputs = renderGithubOutputs(planCiSteps(workspaceScope));
		expect(outputs).toContain('build=all');
		expect(outputs).toContain('tests=all');
		expect(outputs).not.toContain('deferred_test_files=');
	});
});
