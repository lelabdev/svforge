#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Required successful jobs in the exact main push CI run for a stable release. */
export const REQUIRED_RELEASE_JOBS = [
	'quality',
	'docker-builder',
	'main-smoke',
	'Release documentation',
	'Release user journey',
	...[
		'base',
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

/** Validate immutable commit/run metadata, every pre-publish gate, and its dist artifact. */
export function validateReleaseProof({ commit, run, jobs, artifacts }) {
	if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Release proof requires a full commit SHA.');
	if (
		run.head_sha !== commit || run.head_branch !== 'main' || run.event !== 'push' ||
		run.status !== 'completed' || run.conclusion !== 'success'
	) throw new Error(`No successful main push CI run exists for release commit ${commit}.`);

	const successfulJobs = new Set(
		jobs.filter((job) => job.status === 'completed' && job.conclusion === 'success').map((job) => job.name)
	);
	const missingJobs = REQUIRED_RELEASE_JOBS.filter((name) => !successfulJobs.has(name));
	if (missingJobs.length) throw new Error(`Exact-SHA CI proof is missing successful job(s): ${missingJobs.join(', ')}.`);

	const artifactName = `stable-release-dist-${commit}`;
	const artifact = artifacts.find((item) => item.name === artifactName && !item.expired && item.size_in_bytes > 0);
	if (!artifact) throw new Error(`Exact-SHA CI artifact ${artifactName} is missing, expired, or empty.`);
	return { ci_run_id: String(run.id), artifact_name: artifactName };
}

/** Find the newest successful exact-SHA main-push run containing every release proof. */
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
		.filter((run) => run.head_sha === commit && run.head_branch === 'main' && run.event === 'push' && run.status === 'completed' && run.conclusion === 'success')
		.sort((a, b) => Date.parse(b.updated_at ?? b.created_at) - Date.parse(a.updated_at ?? a.created_at));

	const failures = [];
	for (const run of candidates) {
		try {
			const [{ jobs = [] }, { artifacts = [] }] = await Promise.all([
				getJson(fetchImpl, `${API_ROOT}/repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`, token),
				getJson(fetchImpl, `${API_ROOT}/repos/${repository}/actions/runs/${run.id}/artifacts?per_page=100`, token)
			]);
			return validateReleaseProof({ commit, run, jobs, artifacts });
		} catch (error) {
			failures.push(error instanceof Error ? error.message : String(error));
		}
	}
	throw new Error(`No successful release-validation proof for ${commit}${failures.length ? `: ${failures.join(' | ')}` : '.'}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	const [, , commit, repository] = process.argv;
	try {
		const proof = await findStableReleaseProof({ commit, repository, token: process.env.GH_TOKEN });
		for (const [key, value] of Object.entries(proof)) console.log(`${key}=${value}`);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	}
}
