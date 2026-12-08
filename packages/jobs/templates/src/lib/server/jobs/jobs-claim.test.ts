import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

// #312 — integration suites NEVER read the application .env: the database
// comes exclusively from TEST_DATABASE_URL (a dedicated test database,
// enforced by resolveTestDbUrl). Without it the suite skips cleanly.
const hasDb = !!process.env.TEST_DATABASE_URL;
const d = hasDb ? describe : describe.skip;

vi.mock('$app/env/private', async () => {
	const { resolveTestDbUrl } = await import('../test-db');
	return {
		DATABASE_URL: resolveTestDbUrl(),
		ORIGIN: 'http://localhost:5173',
		BETTER_AUTH_SECRET: 'sforge-integration-secret-0123456789abcdef',
		SIGNUP_MODE: 'closed'
	};
});

import { db } from '#lib/server/db/index.js';
import { jobs } from './schema';
import { jobsApi, define, NonRetryableJobError } from './index';
import { startJobRunner, stopJobRunner, runnerState } from './runner';
import { eq, like } from 'drizzle-orm';
import { resolveTestDbUrl } from '../test-db';

/**
 * #328 — real-PostgreSQL behavioral contract of the jobs foundation:
 * atomic claims (FOR UPDATE SKIP LOCKED), lease expiry recovery, heartbeat,
 * idempotent replay, backoff, non-retryable errors and a graceful worker
 * shutdown. Runs in the dashboard-foundations profile (CI provides PostgreSQL);
 * skips cleanly when no database is configured.
 */

// Run-scoped type prefix (#312): two concurrent runs on the same dedicated
// test database never claim or delete each other's rows.
const TEST_PREFIX = `claimtest-${crypto.randomUUID().slice(0, 8)}-`;

d('jobs claim contract (#328, real PostgreSQL)', () => {
	const executed: Record<string, number> = {};

	const count = (id: string) => (executed[id] ?? 0);
	const record = (id: string) => {
		executed[id] = (executed[id] ?? 0) + 1;
	};

	beforeAll(async () => {
		await db.delete(jobs).where(like(jobs.type, `${TEST_PREFIX}%`));
	});

	afterAll(async () => {
		await db.delete(jobs).where(like(jobs.type, `${TEST_PREFIX}%`));
	});

	it('two concurrent workers never claim the same job', async () => {
		define(`${TEST_PREFIX}race`, async (payload) => {
			record(String((payload as { i: number }).i));
			return { ok: true };
		});
		for (let i = 0; i < 4; i++) await jobsApi.enqueue(`${TEST_PREFIX}race`, { i });
		// Two workers claim and run batches concurrently. The claim runs inside
		// a transaction holding FOR UPDATE SKIP LOCKED row locks, so overlapping
		// batches must split the queue — never share a job.
		const [a, b] = await Promise.all([jobsApi.processNextBatch(2), jobsApi.processNextBatch(2)]);
		expect(a + b).toBe(4);
		// 4 distinct payloads, each executed exactly once across both workers
		expect(Object.keys(executed).sort()).toEqual(['0', '1', '2', '3']);
		for (const n of Object.values(executed)) expect(n).toBe(1);
		const rows = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}race`));
		for (const row of rows) expect(row.status).toBe('completed');
	});

	it('an expired lease makes a claimed job claimable again (crash recovery) and the idempotent handler is replayed', async () => {
		await jobsApi.enqueue(`${TEST_PREFIX}lease`, { n: 1 });
		let runs = 0;
		define(`${TEST_PREFIX}lease`, async (_payload, ctx) => {
			runs += 1;
			const attempt = runs;
			await ctx.progress(10);
			if (attempt === 1) await new Promise((r) => setTimeout(r, 200)); // first "worker" dies mid-flight
			return { ok: attempt };
		});
		const first = jobsApi.processNextBatch(1, 50); // 50ms lease, dies at +200ms
		// Wait for the first claim to actually hold the lease, then expire it
		// IN THE DATABASE — racing real timers (sleep 120 vs a progress()
		// renewal at t+50..70) was flaky under load (#426 CI).
		await vi.waitFor(async () => {
			const [claimed] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}lease`));
			expect(claimed?.status).toBe('running');
		});
		await db
			.update(jobs)
			.set({ leaseUntil: new Date(Date.now() - 1000) })
			.where(eq(jobs.type, `${TEST_PREFIX}lease`));
		const second = jobsApi.processNextBatch(1, 50); // second worker reclaims the expired lease
		await Promise.all([first, second]);
		expect(runs).toBe(2); // at-least-once: replayed after crash
		const [row] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}lease`));
		expect(row.status).toBe('completed');
		expect(row.result).toEqual({ ok: 2 });
		expect(row.attempts).toBe(2);
	}, 15000);

	it('a stale attempt cannot overwrite an active retry or its running heartbeat/progress', async () => {
		await jobsApi.enqueue(`${TEST_PREFIX}fence`, { n: 1 });
		let rejectFirst!: (error: Error) => void;
		let firstStarted!: () => void;
		let secondStarted!: () => void;
		let releaseSecond!: () => void;
		let staleContext: import('./index').JobHandlerContext | undefined;
		const firstSignal = new Promise<void>((resolve) => (firstStarted = resolve));
		const secondSignal = new Promise<void>((resolve) => (secondStarted = resolve));
		const secondGate = new Promise<void>((resolve) => (releaseSecond = resolve));
		let runs = 0;
		define(`${TEST_PREFIX}fence`, async (_payload, context) => {
			runs++;
			if (runs === 1) {
				staleContext = context;
				firstStarted();
				return new Promise((_resolve, reject) => (rejectFirst = reject));
			}
			await context.progress(45);
			secondStarted();
			await secondGate;
			return { winner: 'second' };
		});
		const first = jobsApi.processNextBatch(1, 1000);
		await firstSignal;
		await db.update(jobs).set({ leaseUntil: new Date(Date.now() - 1) }).where(eq(jobs.type, `${TEST_PREFIX}fence`));
		const second = jobsApi.processNextBatch(1, 1000);
		try {
			await secondSignal;
			const [activeRetryBeforeStaleWrites] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}fence`));
			expect(activeRetryBeforeStaleWrites.status).toBe('running');
			expect(activeRetryBeforeStaleWrites.attempts).toBe(2);
			await staleContext!.heartbeat();
			await staleContext!.progress(1);
			const [activeRetryAfterStaleWrites] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}fence`));
			expect(activeRetryAfterStaleWrites.status).toBe('running');
			expect(activeRetryAfterStaleWrites.attempts).toBe(2);
			expect(activeRetryAfterStaleWrites.progress).toBe(activeRetryBeforeStaleWrites.progress);
			expect(activeRetryAfterStaleWrites.leaseUntil).toEqual(activeRetryBeforeStaleWrites.leaseUntil);
			rejectFirst(new Error('late failure'));
			await first;
		} finally {
			releaseSecond();
		}
		await second;
		const [row] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}fence`));
		expect(row.status).toBe('completed');
		expect(row.result).toEqual({ winner: 'second' });
		expect(row.error).toBeNull();
	});

	it('an abandoned final attempt becomes terminal when its lease expires', async () => {
		await jobsApi.enqueue(`${TEST_PREFIX}abandoned`, { n: 1 }, 1);
		await jobsApi.claimBatch(1, 10);
		await db.update(jobs).set({ leaseUntil: new Date(Date.now() - 1) }).where(eq(jobs.type, `${TEST_PREFIX}abandoned`));
		expect(await jobsApi.claimBatch(1, 10)).toHaveLength(0);
		const [row] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}abandoned`));
		expect(row.status).toBe('failed');
		expect(row.attempts).toBe(1);
	});

	it('a failed database write waits for sibling handlers before rejecting the batch', async () => {
		await jobsApi.enqueue(`${TEST_PREFIX}write-failure`, { n: 1 });
		await jobsApi.enqueue(`${TEST_PREFIX}write-failure-slow`, { n: 2 });
		let releaseSlow!: () => void;
		let slowStarted!: () => void;
		const slowGate = new Promise<void>((resolve) => (releaseSlow = resolve));
		const slowSignal = new Promise<void>((resolve) => (slowStarted = resolve));
		define(`${TEST_PREFIX}write-failure-slow`, async () => {
			slowStarted();
			await slowGate;
			return { ok: true };
		});
		const update = vi.spyOn(db, 'update').mockImplementationOnce(() => {
			throw new Error('simulated database write failure');
		});
		try {
			const batch = jobsApi.processNextBatch(2);
			await slowSignal;
			let settled = false;
			void batch.finally(() => (settled = true)).catch(() => {});
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(settled).toBe(false);
			releaseSlow();
			const rejection = await batch.catch((error: unknown) => error);
			expect(rejection).toBeInstanceOf(AggregateError);
			expect((rejection as AggregateError).errors).toContainEqual(expect.objectContaining({ message: 'simulated database write failure' }));
		} finally {
			releaseSlow();
			update.mockRestore();
		}
	});

	it('runs both jobs in one batch concurrently, before the first handler finishes', async () => {
		await jobsApi.enqueue(`${TEST_PREFIX}slow-batch`, { n: 1 });
		await jobsApi.enqueue(`${TEST_PREFIX}slow-batch`, { n: 2 });
		let releaseFirst!: () => void;
		let firstStarted!: () => void;
		let secondStarted!: () => void;
		const firstGate = new Promise<void>((resolve) => (releaseFirst = resolve));
		const firstSignal = new Promise<void>((resolve) => (firstStarted = resolve));
		const secondSignal = new Promise<void>((resolve) => (secondStarted = resolve));
		define(`${TEST_PREFIX}slow-batch`, async (payload) => {
			const n = (payload as { n: number }).n;
			if (n === 1) {
				firstStarted();
				await firstGate;
			} else secondStarted();
			return { n };
		});
		const batch = jobsApi.processNextBatch(2, 5_000);
		try {
			await firstSignal;
			await Promise.race([
				secondSignal,
				new Promise<never>((_, reject) => setTimeout(() => reject(new Error('second job did not start concurrently')), 500))
			]);
		} finally {
			releaseFirst();
		}
		expect(await batch).toBe(2);
		const rows = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}slow-batch`));
		expect(rows.every((row) => row.status === 'completed')).toBe(true);
	});

	it('a live heartbeat keeps the lease alive — no duplicate execution', async () => {
		await jobsApi.enqueue(`${TEST_PREFIX}heartbeat`, { n: 1 });
		let runs = 0;
		define(`${TEST_PREFIX}heartbeat`, async (_payload, ctx) => {
			runs += 1;
			// long work keeps renewing the claim through heartbeats (60ms lease):
			// last renewal at ≈t+55 keeps the lease alive past t+80.
			await ctx.heartbeat();
			await new Promise((r) => setTimeout(r, 50));
			await ctx.heartbeat();
			await new Promise((r) => setTimeout(r, 70));
			return { ok: true };
		});
		const first = jobsApi.processNextBatch(1, 60);
		await new Promise((r) => setTimeout(r, 80)); // without the renewals, the lease would have expired here
		const second = jobsApi.processNextBatch(1, 60); // …but the heartbeats renewed it
		await Promise.all([first, second]);
		expect(runs).toBe(1);
	});

	it('retryable failures back off before the next attempt', async () => {
		await jobsApi.enqueue(`${TEST_PREFIX}backoff`, { n: 1 }, 3);
		let calls = 0;
		define(`${TEST_PREFIX}backoff`, async () => {
			calls += 1;
			if (calls === 1) throw new Error('transient');
			return { ok: true };
		});
		await jobsApi.processNextBatch(1);
		let [row] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}backoff`));
		expect(row.status).toBe('queued');
		expect(row.attempts).toBe(1);
		expect(row.error).toContain('transient');
		expect(row.runAfter).not.toBeNull();
		// backoff: an immediate second batch must NOT pick it up
		const claimed = await jobsApi.processNextBatch(1);
		expect(claimed).toBe(0);
		// once the backoff elapsed, the job runs again and completes
		await new Promise((r) => setTimeout(r, 1100));
		await jobsApi.processNextBatch(1);
		[row] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}backoff`));
		expect(row.status).toBe('completed');
		expect(row.attempts).toBe(2);
		expect(row.error).toBeNull();
	});

	it('bounded retries: the handler runs EXACTLY maxAttempts times (#391 regression)', async () => {
		await jobsApi.enqueue(`${TEST_PREFIX}bounded`, { n: 1 }, 3);
		let runs = 0;
		define(`${TEST_PREFIX}bounded`, async () => {
			runs += 1;
			throw new Error('always fails');
		});
		for (let attempt = 1; attempt <= 3; attempt++) {
			await jobsApi.processNextBatch(1);
			expect(runs).toBe(attempt);
			const [row] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}bounded`));
			if (attempt < 3) {
				// skip the backoff window deterministically between attempts
				await db.update(jobs).set({ runAfter: new Date(Date.now() - 1) }).where(eq(jobs.type, `${TEST_PREFIX}bounded`));
			}
		}
		const fourth = await jobsApi.processNextBatch(1);
		expect(fourth).toBe(0);
		expect(runs).toBe(3);
		const [row] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}bounded`));
		expect(row.status).toBe('failed');
		expect(row.attempts).toBe(3);
	});

	it('a NonRetryableJobError fails the job immediately (no retry)', async () => {
		await jobsApi.enqueue(`${TEST_PREFIX}permanent`, { n: 1 }, 3);
		let calls = 0;
		define(`${TEST_PREFIX}permanent`, async () => {
			calls += 1;
			throw new NonRetryableJobError('bad payload shape');
		});
		await jobsApi.processNextBatch(1);
		expect(calls).toBe(1);
		const [row] = await db.select().from(jobs).where(eq(jobs.type, `${TEST_PREFIX}permanent`));
		expect(row.status).toBe('failed');
		expect(row.attempts).toBe(1);
		expect(row.finishedAt).not.toBeNull();
	});

	it('the worker drains gracefully: stopJobRunner resolves after the in-flight batch', async () => {
		for (let i = 0; i < 3; i++) await jobsApi.enqueue(`${TEST_PREFIX}runner`, { i });
		let handlerRuns = 0;
		define(`${TEST_PREFIX}runner`, async () => {
			handlerRuns += 1;
			await new Promise((r) => setTimeout(r, 120));
			return { ok: true };
		});
		startJobRunner(15, 1, { leaseMs: 5_000 });
		// wait until the first tick is mid-handler
		for (let i = 0; i < 50 && handlerRuns === 0; i++) await new Promise((r) => setTimeout(r, 10));
		expect(handlerRuns).toBeGreaterThanOrEqual(1);
		const inFlightEnd = Date.now() + 120; // roughly when the active handler finishes
		await stopJobRunner(); // must NOT resolve before the active batch completes
		expect(Date.now()).toBeGreaterThanOrEqual(inFlightEnd - 20);
		expect(runnerState().active).toBe(false);
		const after = handlerRuns;
		await new Promise((r) => setTimeout(r, 80));
		expect(handlerRuns).toBe(after); // no new tick after stop
	});

	it('the standalone worker loads registered handlers, polls PostgreSQL and drains on SIGTERM', async () => {
		const handlersPath = 'src/lib/server/jobs/handlers.ts';
		const originalHandlers = readFileSync(handlersPath, 'utf8');
		const type = `${TEST_PREFIX}standalone-worker`;
		writeFileSync(handlersPath, `${originalHandlers}\n\ndefine(${JSON.stringify(type)}, async (payload) => ({ worker: payload.value }));\n`);
		const queued = await jobsApi.enqueue(type, { value: 'completed by standalone worker' });
		const unknown = await jobsApi.enqueue(`${TEST_PREFIX}worker-unknown`, {});
		const child = spawn('bun', ['src/lib/server/jobs/worker.ts'], {
			cwd: process.cwd(),
			env: { ...process.env, DATABASE_URL: resolveTestDbUrl() },
			stdio: 'ignore'
		});
		const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
		try {
			await vi.waitFor(async () => {
				const completed = await jobsApi.get(queued.id);
				const failed = await jobsApi.get(unknown.id);
				expect(completed?.status).toBe('completed');
				expect(completed?.result).toEqual({ worker: 'completed by standalone worker' });
				expect(failed?.status).toBe('failed');
				expect(failed?.error).toBe('Unknown handler');
			}, { timeout: 15_000 });
			expect(child.exitCode).toBeNull();
			child.kill('SIGTERM');
			expect(await exited).toBe(0);
		} finally {
			if (child.exitCode === null) child.kill('SIGKILL');
			writeFileSync(handlersPath, originalHandlers);
		}
	}, 20_000);

	it('the web runtime never auto-starts the poller (#328)', async () => {
		const { readFileSync: rf } = await import('node:fs');
		const hooks = rf('src/hooks.server.ts', 'utf8');
		expect(hooks).not.toContain('startJobRunner');
	});
});
