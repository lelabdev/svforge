#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Checks supplied by the existing main CI run and reused for any release SHA. */
export const SHARED_CI_JOBS = ['quality', 'docker-builder', 'main-smoke'];

/** Release-only checks attached to the Version Packages commit. */
export const RELEASE_JOBS = [
	'Release documentation',
	'Release user journey',
	...[
		'dashboard',
		'dashboard-playwright',
		'base-blog',
		'base-modules',
		'dashboard-foundations',
		'base-ui-modules',
		'dashboard-integrations',
		'create-cli'
	].map((profile) => `Release scaffold (${profile})`)
];

export const REQUIRED_RELEASE_JOBS = [...SHARED_CI_JOBS, ...RELEASE_JOBS];
const API_ROOT = 'https://api.github.com';
const apiHeaders = (token) => ({
	Accept: 'application/vnd.github+json',
	Authorization: `Bearer ${token}`,
	'X-GitHub-Api-Version': '2022-11-28'
});

async function getJson(fetchImpl, url, token) {
	const response = await fetchImpl(url, { headers: apiHeaders(token) });
	if (!response.ok) throw new Error(`GitHub Actions API ${response.status} for ${url}`);
	return response.json();
}

/** Classify exact-SHA evidence without treating missing jobs/artifacts as success. */
export function validateReleaseProof({ commit, run, jobs, artifacts }) {
	if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Release proof requires a full commit SHA.');
	if (
		run.head_sha !== commit || run.head_branch !== 'main' || run.event !== 'push' || run.status !== 'completed'
	) throw new Error(`No completed main push CI run exists for release commit ${commit}.`);

	const successfulJobs = new Set(
		jobs.filter((job) => job.status === 'completed' && job.conclusion === 'success').map((job) => job.name)
	);
	const artifactName = `stable-release-dist-${commit}`;
	const artifact = artifacts.find((item) => item.name === artifactName && !item.expired && item.size_in_bytes > 0);
	const qualityPassed = successfulJobs.has('quality');
	const releaseChecksMissing = REQUIRED_RELEASE_JOBS.filter((name) => !successfulJobs.has(name));

	let recovery_mode;
	if (qualityPassed && releaseChecksMissing.length === 0 && artifact) recovery_mode = 'reuse';
	else if (qualityPassed && releaseChecksMissing.length === 0) recovery_mode = 'artifact-only';
	else if (qualityPassed) recovery_mode = 'release-only';
	else recovery_mode = 'full';

	// Old approved commits have shared quality evidence but predate release-only
	// jobs. Their Base smoke predates the browser variant, so recovery performs
	// that missing check too. Keep this explicit until all eligible SHAs have
	// current release-profile proof.
	const hasReleaseScaffoldEvidence = RELEASE_JOBS.some((name) => name.startsWith('Release scaffold (') && successfulJobs.has(name));
	const recoveryJobs = recovery_mode === 'full'
		? [...REQUIRED_RELEASE_JOBS, 'Release scaffold (base)']
		: recovery_mode === 'release-only'
			? [...releaseChecksMissing, ...(!hasReleaseScaffoldEvidence ? ['Release scaffold (base)'] : [])]
			: [];

	return {
		recovery_mode,
		ci_run_id: String(run.id ?? ''),
		artifact_name: artifact ? artifactName : '',
		missing_jobs: recoveryJobs
	};
}

/** Find the strongest exact-SHA main-push evidence; never consult another SHA or event. */
export async function findStableReleaseProof({ commit, repository, token, fetchImpl = fetch }) {
	if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Release proof requires a full commit SHA.');
	if (!/^[^/]+\/[^/]+$/.test(repository)) throw new Error('Release proof requires owner/repository.');
	if (!token) throw new Error('Release proof requires a GitHub Actions read token.');

	const query = new URLSearchParams({ branch: 'main', event: 'push', head_sha: commit, status: 'completed', per_page: '100' });
	const { workflow_runs: runs = [] } = await getJson(
		fetchImpl,
		`${API_ROOT}/repos/${repository}/actions/workflows/ci.yml/runs?${query}`,
		token
	);
	const candidates = runs
		.filter((run) => run.head_sha === commit && run.head_branch === 'main' && run.event === 'push' && run.status === 'completed')
		.sort((a, b) => Date.parse(b.updated_at ?? b.created_at) - Date.parse(a.updated_at ?? a.created_at));

	let best;
	const rank = { full: 0, 'release-only': 1, 'artifact-only': 2, reuse: 3 };
	for (const run of candidates) {
		const [{ jobs = [] }, { artifacts = [] }] = await Promise.all([
			getJson(fetchImpl, `${API_ROOT}/repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`, token),
			getJson(fetchImpl, `${API_ROOT}/repos/${repository}/actions/runs/${run.id}/artifacts?per_page=100`, token)
		]);
		const proof = validateReleaseProof({ commit, run, jobs, artifacts });
		if (!best || rank[proof.recovery_mode] > rank[best.recovery_mode]) best = proof;
		if (proof.recovery_mode === 'reuse') return proof;
	}

	// No CI run exists for an authorized legacy SHA: the explicit publisher
	// dispatch performs the complete current validation against that source SHA.
	return best ?? {
		recovery_mode: 'full',
		ci_run_id: '',
		artifact_name: '',
		missing_jobs: REQUIRED_RELEASE_JOBS
	};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	const [, , commit, repository] = process.argv;
	try {
		const proof = await findStableReleaseProof({ commit, repository, token: process.env.GH_TOKEN });
		for (const [key, value] of Object.entries(proof)) {
			console.log(`${key}=${Array.isArray(value) ? value.join(',') : value}`);
		}
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
