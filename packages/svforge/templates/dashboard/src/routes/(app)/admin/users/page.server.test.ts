import { describe, it, expect, vi, beforeEach } from 'vitest';
import { userActionHref } from './action-url.js';

// Mock the server modules
vi.mock('#lib/server/db/index.js', () => {
	const mockQuery = {
		select: vi.fn(() => mockQuery),
		from: vi.fn(() => mockQuery),
		where: vi.fn(() => mockQuery),
		limit: vi.fn(() => []),
		offset: vi.fn(() => []),
		orderBy: vi.fn(() => mockQuery),
		insert: vi.fn(() => ({ values: vi.fn() })),
		update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
		delete: vi.fn(() => ({ where: vi.fn() })),
		transaction: vi.fn(async (cb: Function) => cb({
			delete: vi.fn(() => ({ where: vi.fn() })),
			update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) }))
		}))
	};
	return { db: mockQuery };
});

vi.mock('#lib/server/db/schema.js', () => ({
	user: { id: 'id', email: 'email', name: 'name', emailVerified: 'emailVerified', disabled: 'disabled', createdAt: 'createdAt' },
	account: { userId: 'userId' },
	session: { userId: 'userId' }
}));

vi.mock('#lib/server/admin.js', () => ({
	isAdmin: vi.fn()
}));

vi.mock('better-auth/crypto', () => ({
	hashPassword: vi.fn(() => 'hashed-pw')
}));

vi.mock('drizzle-orm', () => ({
	desc: vi.fn((column: unknown) => ({ direction: 'desc', column })),
	eq: vi.fn(),
	ilike: vi.fn((column: unknown, pattern: string) => ({ column, pattern })),
	or: vi.fn((...conditions: unknown[]) => conditions),
	sql: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => ({ strings: [...strings], values }))
}));

/**
 * Tests for the admin users page server — authorization, validation,
 * and user management actions.
 */
describe('admin users +page.server — pagination and search', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns the second page from a bounded ordered query and detects a next page', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);
		const { db } = await import('#lib/server/db/index.js');
		const { user } = await import('#lib/server/db/schema.js');
		const { desc } = await import('drizzle-orm');
		const secondPage = Array.from({ length: 51 }, (_, index) => ({
			id: `user-${index + 51}`, name: `User ${index + 51}`, email: `user${index + 51}@example.com`
		}));
		const offset = vi.fn(() => secondPage);
		(db.select as any).mockReturnValueOnce({
			from: vi.fn(() => ({ where: vi.fn(() => ({ orderBy: vi.fn(() => ({ limit: vi.fn(() => ({ offset })) })) })) }))
		});

		const mod = await import('./+page.server');
		const result = await mod.load({ locals: { user: { id: 'admin1' } }, url: new URL('http://test/admin/users?page=2') } as any);
		if (!result) throw new Error('Expected paginated load data');

		expect(result).toMatchObject({ page: 2, search: '', hasNextPage: true });
		expect(result.users).toHaveLength(50);
		expect(result.users[0]?.id).toBe('user-51');
		expect(result.users[49]?.id).toBe('user-100');
		expect(offset).toHaveBeenCalledWith(50);
		expect((db.select as any).mock.results[0]?.value.from).toHaveBeenCalledWith(user);
		expect((db.select as any).mock.results[0]?.value.from.mock.results[0]?.value.where.mock.results[0]?.value.orderBy)
			.toHaveBeenCalledWith(desc(user.createdAt), desc(user.id));
	});

	it('searches name and email before pagination, including matches beyond page one', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);
		const { db } = await import('#lib/server/db/index.js');
		const { user } = await import('#lib/server/db/schema.js');
		const { ilike, or } = await import('drizzle-orm');
		const match = { id: 'match', name: 'Other', email: 'needle@example.com' };
		const offset = vi.fn(() => [match]);
		(db.select as any).mockReturnValueOnce({
			from: vi.fn(() => ({ where: vi.fn(() => ({ orderBy: vi.fn(() => ({ limit: vi.fn(() => ({ offset })) })) })) }))
		});
		const mod = await import('./+page.server');
		const result = await mod.load({ locals: { user: { id: 'admin1' } }, url: new URL('http://test/admin/users?q=needle&page=3') } as any);
		if (!result) throw new Error('Expected search load data');

		expect(result).toMatchObject({ users: [match], search: 'needle', page: 3, hasNextPage: false });
		expect(ilike).toHaveBeenCalledWith(user.name, '%needle%');
		expect(ilike).toHaveBeenCalledWith(user.email, '%needle%');
		expect(or).toHaveBeenCalled();
		expect(offset).toHaveBeenCalledWith(100);
	});

	it('defaults an invalid page to one', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);
		const { db } = await import('#lib/server/db/index.js');
		const offset = vi.fn(() => []);
		(db.select as any).mockReturnValueOnce({
			from: vi.fn(() => ({ where: vi.fn(() => ({ orderBy: vi.fn(() => ({ limit: vi.fn(() => ({ offset })) })) })) }))
		});
		const mod = await import('./+page.server');
		const result = await mod.load({ locals: { user: { id: 'admin1' } }, url: new URL('http://test/admin/users?page=-1') } as any);
		expect(result).toMatchObject({ users: [], page: 1, hasNextPage: false });
		expect(offset).toHaveBeenCalledWith(0);
	});
});
describe('admin users action URLs', () => {
	it('preserves search and page for native named POST actions', () => {
		const currentUrl = new URL('http://test/admin/users?q=needle&page=2');
		const href = userActionHref(currentUrl, 'toggleStatus');
		const actionUrl = new URL(href, currentUrl);

		expect(actionUrl.pathname).toBe('/admin/users');
		expect(actionUrl.searchParams.get('q')).toBe('needle');
		expect(actionUrl.searchParams.get('page')).toBe('2');
		expect(actionUrl.searchParams.has('?/toggleStatus')).toBe(true);
	});
});

describe('admin users +page.server — authorization', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('rejects non-admin users with 403', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(false);

		const mod = await import('./+page.server');
		await expect(
			mod.actions.create({
				locals: { user: { id: 'nonadmin' } },
				request: new Request('http://test', { method: 'POST' })
			} as any)
		).rejects.toThrow();
	});

	it('rejects anonymous users with 401', async () => {
		const mod = await import('./+page.server');
		await expect(
			mod.actions.update({
				locals: { user: null },
				request: new Request('http://test', { method: 'POST' })
			} as any)
		).rejects.toThrow();
	});
});

describe('admin users +page.server — validation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('returns 400 for missing fields on create', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);

		const mod = await import('./+page.server');
		const formData = new FormData();
		// Missing name and password
		formData.set('email', 'test@test.com');

		const result = await mod.actions.create({
			locals: { user: { id: 'admin1' } },
			request: { formData: async () => formData }
		} as any);

		expect((result as { status: number }).status).toBe(400);
	});
});

describe('admin users +page.server — user management', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it.each([
		{ label: 'changed email', currentEmail: 'old@example.com', submittedEmail: 'new@example.com', expectedReset: true },
		{ label: 'name only', currentEmail: 'user@example.com', submittedEmail: 'user@example.com', expectedReset: false },
		{ label: 'email casing only', currentEmail: 'User@example.com', submittedEmail: 'USER@EXAMPLE.COM', expectedReset: false }
	])('preserves verification only when the persisted and normalized emails match ($label)', async ({ currentEmail, submittedEmail, expectedReset }) => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);
		const { db } = await import('#lib/server/db/index.js');
		const { user } = await import('#lib/server/db/schema.js');
		const setUser = vi.fn((_values: Record<string, unknown>) => ({ where: vi.fn() }));
		(db.select as any).mockReturnValueOnce({ from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(() => []) })) })) });
		(db.update as any).mockReturnValueOnce({ set: setUser });

		const mod = await import('./+page.server');
		const formData = new FormData();
		formData.set('id', 'user-1');
		formData.set('name', 'Updated name');
		formData.set('email', submittedEmail);
		const result = await mod.actions.update({
			locals: { user: { id: 'admin1' } },
			request: { formData: async () => formData }
		} as any);

		expect(result).toMatchObject({ success: true, code: 'updated' });
		const update = setUser.mock.calls[0]?.[0];
		expect(update).toBeDefined();
		if (!update) throw new Error('Expected the user update payload');
		expect(update).toHaveProperty('email', submittedEmail.toLowerCase());
		expect(db.select).toHaveBeenCalledTimes(1); // only the duplicate-address check, not a stale-current-value read
		expect(expectedReset).toBe(currentEmail.toLowerCase() !== submittedEmail.toLowerCase());

		const verification = update.emailVerified as { strings: string[]; values: unknown[] };
		expect(verification.strings.join('?')).toBe('CASE WHEN lower(?) = ? THEN ? ELSE false END');
		expect(verification.values).toEqual([user.email, submittedEmail.toLowerCase(), user.emailVerified]);
	});

	it('deactivates a user without deleting their identity and revokes every session', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);

		const { db } = await import('#lib/server/db/index.js');
		const { user } = await import('#lib/server/db/schema.js');
		const { eq } = await import('drizzle-orm');
		vi.mocked(eq).mockImplementation((column: unknown, value: unknown) => ({ column, value }) as never);
		const updateWhere = vi.fn();
		const setUser = vi.fn(() => ({ where: updateWhere }));
		const updateUser = vi.fn(() => ({ set: setUser }));
		const deleteSession = vi.fn(() => ({ where: vi.fn() }));
		(db.select as any).mockReturnValueOnce({
			from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(() => [{ id: 'user-1', disabled: false }]) })) }))
		});
		(db.transaction as any).mockImplementationOnce(async (callback: Function) =>
			callback({ delete: deleteSession, update: updateUser })
		);

		const mod = await import('./+page.server');
		const formData = new FormData();
		formData.set('id', 'user-1');
		formData.set('disabled', 'true');
		const result = await mod.actions.toggleStatus({
			locals: { user: { id: 'admin1' } },
			request: { formData: async () => formData }
		} as any);

		expect(result).toMatchObject({ success: true, code: 'deactivated' });
		expect(updateUser).toHaveBeenCalledWith(user);
		expect(setUser).toHaveBeenCalledWith(expect.objectContaining({ disabled: true }));
		expect(updateWhere).toHaveBeenCalledWith({ column: user.id, value: 'user-1' });
		expect(deleteSession).toHaveBeenCalledTimes(1);
	});

	it('refuses self-deactivation before updating the user or deleting sessions', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);

		const { db } = await import('#lib/server/db/index.js');
		const mod = await import('./+page.server');
		const formData = new FormData();
		formData.set('id', 'admin1');
		formData.set('disabled', 'true');
		const result = await mod.actions.toggleStatus({
			locals: { user: { id: 'admin1' } },
			request: { formData: async () => formData }
		} as any);

		expect(result).toMatchObject({ status: 400, data: { code: 'self_deactivate' } });
		expect(db.update).not.toHaveBeenCalled();
		expect(db.delete).not.toHaveBeenCalled();
		expect(db.transaction).not.toHaveBeenCalled();
	});

	it('reactivates a user without revoking sessions', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);

		const { db } = await import('#lib/server/db/index.js');
		const deleteSession = vi.fn(() => ({ where: vi.fn() }));
		const updateUser = vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) }));
		(db.select as any).mockReturnValueOnce({
			from: vi.fn(() => ({ where: vi.fn(() => ({ limit: vi.fn(() => [{ id: 'user-1', disabled: true }]) })) }))
		});
		(db.transaction as any).mockImplementationOnce(async (callback: Function) =>
			callback({ delete: deleteSession, update: updateUser })
		);

		const mod = await import('./+page.server');
		const formData = new FormData();
		formData.set('id', 'user-1');
		formData.set('disabled', 'false');
		const result = await mod.actions.toggleStatus({
			locals: { user: { id: 'admin1' } },
			request: { formData: async () => formData }
		} as any);

		expect(result).toMatchObject({ success: true, code: 'reactivated' });
		expect(deleteSession).not.toHaveBeenCalled();
	});

	it('allows admin to toggle verification (success)', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);

		const { db } = await import('#lib/server/db/index.js');
		const setUser = vi.fn(() => ({ where: vi.fn() }));
		(db.update as any).mockReturnValueOnce({ set: setUser });
		// Mock that user exists
		(db.select as any).mockReturnValueOnce({
			from: vi.fn(() => ({
				where: vi.fn(() => ({ limit: vi.fn(() => []) })),
				orderBy: vi.fn(() => [])
			}))
		});

		const mod = await import('./+page.server');
		const formData = new FormData();
		formData.set('id', 'user-1');
		formData.set('verified', 'false');

		const result = await mod.actions.toggleVerify({
			locals: { user: { id: 'admin1' } },
			request: { formData: async () => formData }
		} as any);

		expect(result).toHaveProperty('success', true);
		expect(setUser).toHaveBeenCalledWith(expect.objectContaining({ emailVerified: true }));
	});
});
