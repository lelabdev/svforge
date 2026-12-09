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
function createDirectoryQuery(rows: Array<{ id: string; name: string; email: string; createdAt: Date }>) {
	let matchingRows = [...rows];
	let pageSize = rows.length;
	const offset = vi.fn((start: number) => matchingRows.slice(start, start + pageSize));
	const limit = vi.fn((size: number) => {
		pageSize = size;
		return { offset };
	});
	const orderBy = vi.fn((...orders: Array<{ direction: string; column: string }>) => {
		matchingRows.sort((left, right) => {
			for (const order of orders) {
				const comparison = left[order.column as 'id' | 'name' | 'email' | 'createdAt'] < right[order.column as 'id' | 'name' | 'email' | 'createdAt'] ? -1 :
					left[order.column as 'id' | 'name' | 'email' | 'createdAt'] > right[order.column as 'id' | 'name' | 'email' | 'createdAt'] ? 1 : 0;
				if (comparison) return order.direction === 'desc' ? -comparison : comparison;
			}
			return 0;
		});
		return { limit };
	});
	const where = vi.fn((conditions?: Array<{ column: string; pattern: string }>) => {
		if (conditions) {
			matchingRows = matchingRows.filter((row) => conditions.some(({ column, pattern }) => {
				const value = row[column as 'name' | 'email'];
				return value.toLowerCase().includes(pattern.slice(1, -1).toLowerCase());
			}));
		}
		return { orderBy };
	});
	const from = vi.fn(() => ({ where }));
	return { query: { from }, offset, limit, orderBy, where };
}

const directoryRows = Array.from({ length: 152 }, (_, index) => ({
	id: `user-${String(index).padStart(3, '0')}`,
	name: index === 0 ? 'Needle match' : `User ${index}`,
	email: index === 0 ? 'needle@example.com' : `user${index}@example.com`,
	createdAt: new Date(Date.UTC(2026, 0, Math.floor(index / 2)))
}));

describe('admin users +page.server — pagination and search', () => {
	beforeEach(() => vi.clearAllMocks());

	it('returns coherent page one and page two with stable ordering for tied timestamps', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);
		const { db } = await import('#lib/server/db/index.js');
		const { user } = await import('#lib/server/db/schema.js');
		const { desc } = await import('drizzle-orm');
		const first = createDirectoryQuery(directoryRows);
		(db.select as any).mockReturnValueOnce(first.query);
		const mod = await import('./+page.server');
		const pageOne = await mod.load({ locals: { user: { id: 'admin1' } }, url: new URL('http://test/admin/users') } as any);
		if (!pageOne) throw new Error('Expected first-page data');
		expect(pageOne.users.map((row: { id: string }) => row.id)).toEqual(Array.from({ length: 50 }, (_, index) => `user-${String(151 - index).padStart(3, '0')}`));
		expect(pageOne.hasNextPage).toBe(true);
		expect(first.limit).toHaveBeenCalledWith(51);
		expect(first.orderBy).toHaveBeenCalledWith(desc(user.createdAt), desc(user.id));

		const second = createDirectoryQuery(directoryRows);
		(db.select as any).mockReturnValueOnce(second.query);
		const pageTwo = await mod.load({ locals: { user: { id: 'admin1' } }, url: new URL('http://test/admin/users?page=2') } as any);
		if (!pageTwo) throw new Error('Expected second-page data');
		expect(pageTwo.users.map((row: { id: string }) => row.id)).toEqual(Array.from({ length: 50 }, (_, index) => `user-${String(101 - index).padStart(3, '0')}`));
		expect(pageTwo.page).toBe(2);
		expect(pageTwo.hasNextPage).toBe(true);
		expect(second.limit).toHaveBeenCalledWith(51);
		expect(second.offset).toHaveBeenCalledWith(50);
	});

	it('finds a unique match beyond unfiltered page one and returns no rows for an absent match', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);
		const { db } = await import('#lib/server/db/index.js');
		const { user } = await import('#lib/server/db/schema.js');
		const { ilike, or } = await import('drizzle-orm');
		const searchQuery = createDirectoryQuery(directoryRows);
		(db.select as any).mockReturnValueOnce(searchQuery.query);
		const mod = await import('./+page.server');
		const searchResult = await mod.load({ locals: { user: { id: 'admin1' } }, url: new URL('http://test/admin/users?q=needle') } as any);
		if (!searchResult) throw new Error('Expected search results');
		expect(searchResult.users.map((row: { id: string }) => row.id)).toEqual(['user-000']);
		expect(searchResult.page).toBe(1);
		expect(ilike).toHaveBeenCalledWith(user.name, '%needle%');
		expect(ilike).toHaveBeenCalledWith(user.email, '%needle%');
		expect(or).toHaveBeenCalled();
		expect(searchQuery.offset).toHaveBeenCalledWith(0);

		const noMatchQuery = createDirectoryQuery(directoryRows);
		(db.select as any).mockReturnValueOnce(noMatchQuery.query);
		const noMatch = await mod.load({ locals: { user: { id: 'admin1' } }, url: new URL('http://test/admin/users?q=missing') } as any);
		if (!noMatch) throw new Error('Expected empty search result');
		expect(noMatch.users).toEqual([]);
		expect(noMatch.hasNextPage).toBe(false);
	});

	it('defaults an invalid page to one', async () => {
		const { isAdmin } = await import('#lib/server/admin.js');
		vi.mocked(isAdmin).mockResolvedValue(true);
		const { db } = await import('#lib/server/db/index.js');
		const invalidPage = createDirectoryQuery([]);
		(db.select as any).mockReturnValueOnce(invalidPage.query);
		const mod = await import('./+page.server');
		const result = await mod.load({ locals: { user: { id: 'admin1' } }, url: new URL('http://test/admin/users?page=-1') } as any);
		if (!result) throw new Error('Expected page data');
		expect(result).toMatchObject({ users: [], page: 1, hasNextPage: false });
		expect(invalidPage.offset).toHaveBeenCalledWith(0);
	});
});
describe('admin users action URLs', () => {
	it('uses the slash-prefixed named action key without a query', () => {
		const actionUrl = new URL(userActionHref(new URL('http://test/admin/users'), 'create'), 'http://test/admin/users');
		expect(actionUrl.searchParams.has('/create')).toBe(true);
	});

	it('preserves encoded search and page after the named action key', () => {
		const currentUrl = new URL('http://test/admin/users?q=Jean+Dupont%26admin&page=2');
		const actionUrl = new URL(userActionHref(currentUrl, 'toggleStatus'), currentUrl);
		expect(actionUrl.searchParams.get('/toggleStatus')).toBe('');
		expect(actionUrl.searchParams.get('q')).toBe('Jean Dupont&admin');
		expect(actionUrl.searchParams.get('page')).toBe('2');
	});

	it('replaces a prior named-action key on the next native POST', () => {
		const currentUrl = new URL('http://test/admin/users?/toggleStatus&q=needle&page=2');
		const actionUrl = new URL(userActionHref(currentUrl, 'update'), currentUrl);
		expect(actionUrl.searchParams.has('/update')).toBe(true);
		expect(actionUrl.searchParams.has('/toggleStatus')).toBe(false);
		expect(actionUrl.searchParams.get('q')).toBe('needle');
		expect(actionUrl.searchParams.get('page')).toBe('2');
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
