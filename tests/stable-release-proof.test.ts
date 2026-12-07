import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
	findStableReleaseProof,
	RELEASE_JOBS,
	REQUIRED_RELEASE_JOBS,
	SHARED_CI_JOBS,
	validateReleaseProof
} from '../scripts/stable-release-proof.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COMMIT = 'a'.repeat(40);
const RUN_ID = 123456;
const run = { id: RUN_ID, head_sha: COMMIT, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success' };
const jobs = REQUIRED_RELEASE_JOBS.map((name) => ({ name, status: 'completed', conclusion: 'success' }));
const artifacts = [{ name: `stable-release-dist-${COMMIT}`, expired: false, size_in_bytes: 4096 }];

function mockGithubApi(responses: Record<string, unknown>) {
	return vi.fn(async (input: string | URL) => {
		const url = new URL(input);
		const data = responses[url.pathname + url.search];
		if (data === undefined) throw new Error(`Unexpected API request: ${url}`);
		return { ok: true, status: 200, json: async () => data };
	}) as unknown as typeof fetch;
}

const base = '/repos/lelabdev/svforge';
const runsQuery = () => new URLSearchParams({ branch: 'main', event: 'push', head_sha: COMMIT, status: 'completed', per_page: '100' });

function apiResponses(runList: unknown[], entries: Record<number, { jobs: unknown[]; artifacts: unknown[] }>) {
	const responses: Record<string, unknown> = {
		[`${base}/actions/workflows/ci.yml/runs?${runsQuery()}`]: { workflow_runs: runList }
	};
	for (const [id, data] of Object.entries(entries)) {
		responses[`${base}/actions/runs/${id}/jobs?per_page=100`] = { jobs: data.jobs };
		responses[`${base}/actions/runs/${id}/artifacts?per_page=100`] = { artifacts: data.artifacts };
	}
	return responses;
}

describe('exact-SHA stable release proof and recovery (#734)', () => {
	it('reuses a complete successful main-push run and its exact dist artifact', () => {
		expect(REQUIRED_RELEASE_JOBS).not.toContain('Release scaffold (base)');
		expect(REQUIRED_RELEASE_JOBS).toContain('main-smoke');
		expect(validateReleaseProof({ commit: COMMIT, run, jobs, artifacts })).toEqual({
			recovery_mode: 'reuse',
			ci_run_id: String(RUN_ID),
			artifact_name: `stable-release-dist-${COMMIT}`,
			missing_jobs: []
		});
	});

	it.each([
		['different SHA', { ...run, head_sha: 'b'.repeat(40) }],
		['PR event', { ...run, event: 'pull_request' }],
		['other branch', { ...run, head_branch: 'release' }],
		['incomplete run', { ...run, status: 'in_progress' }]
	])('rejects %s as exact-SHA evidence', (_case, invalidRun) => {
		expect(() => validateReleaseProof({ commit: COMMIT, run: invalidRun, jobs, artifacts })).toThrow();
	});

	it('keeps the approved legacy Base validation harness compatible during recovery', () => {
		const legacySha = '5595d645d5ed78afdfbd54c33f7bddef1483fcaf';
		const gitShow = (path: string) =>
			execFileSync('git', ['show', `${legacySha}:${path}`], { cwd: ROOT, encoding: 'utf8' });
		const legacyPackage = JSON.parse(gitShow('packages/svforge/templates/base/package.json')) as {
			scripts: Record<string, string>;
		};
		const legacyHarness = gitShow('scripts/test-scaffold.sh');
		const recovery = readFileSync(resolve(ROOT, 'scripts/stable-release-recovery.sh'), 'utf8');

		expect(legacyPackage.scripts.check).toContain('node svforge-check.mjs');
		expect(legacyPackage.scripts['check:design']).toBeUndefined();
		expect(legacyHarness).not.toContain('SVFORGE_EXCLUDE_SHOWCASE');
		expect(legacyHarness).not.toContain('check:design');
		expect(recovery).not.toContain('cp "$CURRENT_ROOT/scripts/test-scaffold.sh"');
		expect(recovery).not.toContain('cp "$CURRENT_ROOT/scripts/test-user-journey.sh"');
		expect(recovery).not.toContain('cp "$CURRENT_ROOT/scripts/user-journey.mjs"');
	});

	it('recovers the approved legacy SHA by reusing shared CI and running only absent release checks', () => {
		const legacySha = '5595d645d5ed78afdfbd54c33f7bddef1483fcaf';
		const legacyRun = { ...run, id: 41147889919, head_sha: legacySha };
		const legacyJobs = SHARED_CI_JOBS.map((name) => ({ name, status: 'completed', conclusion: 'success' }));
		const proof = validateReleaseProof({ commit: legacySha, run: legacyRun, jobs: legacyJobs, artifacts: [] });

		expect(proof.recovery_mode).toBe('release-only');
		expect(proof.ci_run_id).toBe('41147889919');
		expect(proof.artifact_name).toBe('');
		expect(proof.missing_jobs).toContain('Release scaffold (base)');
		expect(proof.missing_jobs).toEqual(expect.arrayContaining(RELEASE_JOBS));
	});

	it('rebuilds only when all exact-SHA checks passed but the artifact is missing or expired', () => {
		expect(validateReleaseProof({ commit: COMMIT, run, jobs, artifacts: [] }).recovery_mode).toBe('artifact-only');
		expect(validateReleaseProof({
			commit: COMMIT,
			run,
			jobs,
			artifacts: [{ ...artifacts[0], expired: true }]
		}).recovery_mode).toBe('artifact-only');
	});

	it('recovers only missing non-quality jobs when their exact-SHA evidence is incomplete', () => {
		const incomplete = validateReleaseProof({
			commit: COMMIT,
			run,
			jobs: jobs.filter((job) => job.name !== 'docker-builder'),
			artifacts
		});
		expect(incomplete.recovery_mode).toBe('release-only');
		expect(incomplete.missing_jobs).toContain('docker-builder');
	});

	it('does not reuse incomplete gates; it requests full recovery when quality evidence is absent', () => {
		const proof = validateReleaseProof({
			commit: COMMIT,
			run: { ...run, conclusion: 'failure' },
			jobs: jobs.filter((job) => job.name !== 'quality'),
			artifacts
		});
		expect(proof.recovery_mode).toBe('full');
		expect(proof.missing_jobs).toContain('quality');
	});

	it('selects the older complete exact-SHA run over a newer incomplete attempt', async () => {
		const older = { ...run, id: 100, updated_at: '2026-01-01T00:00:00Z' };
		const newer = { ...run, id: 200, updated_at: '2026-02-01T00:00:00Z', conclusion: 'failure' };
		const fetchImpl = mockGithubApi(apiResponses([newer, older], {
			200: { jobs: jobs.filter((job) => job.name !== 'Release user journey'), artifacts },
			100: { jobs, artifacts }
		}));

		expect(await findStableReleaseProof({ commit: COMMIT, repository: 'lelabdev/svforge', token: 'test-token', fetchImpl })).toEqual({
			recovery_mode: 'reuse',
			ci_run_id: '100',
			artifact_name: `stable-release-dist-${COMMIT}`,
			missing_jobs: []
		});
		expect(fetchImpl).toHaveBeenCalledTimes(5);
	});

	it('returns a full-recovery plan for an authorized legacy SHA with no matching CI run', async () => {
		const fetchImpl = mockGithubApi({ [`${base}/actions/workflows/ci.yml/runs?${runsQuery()}`]: { workflow_runs: [] } });
		const proof = await findStableReleaseProof({ commit: COMMIT, repository: 'lelabdev/svforge', token: 'test-token', fetchImpl });
		expect(proof.recovery_mode).toBe('full');
		expect(proof.ci_run_id).toBe('');
		expect(proof.missing_jobs).toEqual(REQUIRED_RELEASE_JOBS);
	});
});
