import { describe, expect, it, vi } from 'vitest';
import { findStableReleaseProof, REQUIRED_RELEASE_JOBS, validateReleaseProof } from '../scripts/stable-release-proof.mjs';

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

describe('exact-SHA stable release proof (#734)', () => {
	it('accepts a complete successful main-push run and its exact dist artifact', () => {
		expect(validateReleaseProof({ commit: COMMIT, run, jobs, artifacts })).toEqual({
			ci_run_id: String(RUN_ID),
			artifact_name: `stable-release-dist-${COMMIT}`
		});
	});

	it.each([
		['different SHA', { ...run, head_sha: 'b'.repeat(40) }],
		['PR event', { ...run, event: 'pull_request' }],
		['other branch', { ...run, head_branch: 'release' }],
		['failed workflow', { ...run, conclusion: 'failure' }]
	])('rejects %s proof', (_case, invalidRun) => {
		expect(() => validateReleaseProof({ commit: COMMIT, run: invalidRun, jobs, artifacts })).toThrow();
	});

	it('rejects any incomplete pre-publish gate or an expired/missing dist artifact', () => {
		expect(() => validateReleaseProof({
			commit: COMMIT,
			run,
			jobs: jobs.filter((job) => job.name !== 'Release scaffold (dashboard)'),
			artifacts
		})).toThrow(/Release scaffold \(dashboard\)/);
		expect(() => validateReleaseProof({ commit: COMMIT, run, jobs, artifacts: [] })).toThrow(/artifact/);
		expect(() => validateReleaseProof({
			commit: COMMIT,
			run,
			jobs,
			artifacts: [{ ...artifacts[0], expired: true }]
		})).toThrow(/artifact/);
	});

	it('queries CI by exact SHA and reuses an older successful run if the newest attempt failed gates', async () => {
		const older = { ...run, id: 100, updated_at: '2026-01-01T00:00:00Z' };
		const newer = { ...run, id: 200, updated_at: '2026-02-01T00:00:00Z' };
		const base = '/repos/lelabdev/svforge';
		const query = new URLSearchParams({ branch: 'main', event: 'push', head_sha: COMMIT, status: 'completed', per_page: '100' });
		const responses = {
			[`${base}/actions/workflows/ci.yml/runs?${query}`]: { workflow_runs: [newer, older] },
			[`${base}/actions/runs/200/jobs?per_page=100`]: { jobs: jobs.filter((job) => job.name !== 'Release user journey') },
			[`${base}/actions/runs/200/artifacts?per_page=100`]: { artifacts },
			[`${base}/actions/runs/100/jobs?per_page=100`]: { jobs },
			[`${base}/actions/runs/100/artifacts?per_page=100`]: { artifacts }
		};
		const fetchImpl = mockGithubApi(responses);

		expect(await findStableReleaseProof({ commit: COMMIT, repository: 'lelabdev/svforge', token: 'test-token', fetchImpl })).toEqual({
			ci_run_id: '100',
			artifact_name: `stable-release-dist-${COMMIT}`
		});
		expect(fetchImpl).toHaveBeenCalledTimes(5);
	});

	it('does not accept an unrelated run returned by a broad API result', async () => {
		const base = '/repos/lelabdev/svforge';
		const query = new URLSearchParams({ branch: 'main', event: 'push', head_sha: COMMIT, status: 'completed', per_page: '100' });
		const fetchImpl = mockGithubApi({ [`${base}/actions/workflows/ci.yml/runs?${query}`]: { workflow_runs: [{ ...run, head_sha: 'b'.repeat(40) }] } });
		await expect(findStableReleaseProof({ commit: COMMIT, repository: 'lelabdev/svforge', token: 'test-token', fetchImpl }))
			.rejects.toThrow(/No successful release-validation proof/);
	});
});
