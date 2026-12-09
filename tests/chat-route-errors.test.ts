import { afterEach, describe, expect, it, vi } from 'vitest';

const service = vi.hoisted(() => ({
	listMessages: vi.fn(),
	markRead: vi.fn(),
	sendMessage: vi.fn(),
	ChatAccessDeniedError: class extends Error {}
}));
vi.mock('#lib/server/chat/index.js', () => ({
	chat: service,
	ChatAccessDeniedError: service.ChatAccessDeniedError
}));
vi.mock('@sveltejs/kit', () => ({
	error: (status: number, body: unknown) => Object.assign(new Error('HttpError'), { status, body }),
	fail: (status: number, data: unknown) => ({ status, data }),
	redirect: (status: number, location: string) => Object.assign(new Error('Redirect'), { status, location })
}));

const routePath = new URL('../packages/chat/templates/src/routes/chat/[id]/+page.server.ts', import.meta.url).pathname;
const { load, actions } = await import(routePath);
const ChatAccessDeniedError = service.ChatAccessDeniedError;

const event = {
	locals: { user: { id: 'user-1' } },
	params: { id: 'conversation-1' },
	request: { formData: async () => new FormData() }
};

const actionEvent = (content = 'hello') => ({
	...event,
	request: { formData: async () => { const data = new FormData(); data.set('content', content); return data; } }
});

afterEach(() => vi.resetAllMocks());

describe('chat route error handling (#707)', () => {
	it('keeps unexpected load details server-side and returns a generic 500', async () => {
		service.listMessages.mockRejectedValue(new Error('database password leaked'));
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(load(event as never)).rejects.toMatchObject({ status: 500, body: { message: 'CHAT_SERVER_ERROR' } });
		expect(log).toHaveBeenCalledWith('Failed to load chat conversation', expect.any(Error));
	});

	it('returns a generic 403 for denied loads', async () => {
		service.listMessages.mockRejectedValue(new ChatAccessDeniedError('private detail'));
		await expect(load(event as never)).rejects.toMatchObject({ status: 403, body: { message: 'Access denied' } });
	});

	it('keeps unexpected send details server-side and returns a generic 500 code', async () => {
		service.sendMessage.mockRejectedValue(new Error('database password leaked'));
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const result = await actions.send(actionEvent() as never);
		expect(result).toEqual({ status: 500, data: { code: 'CHAT_SERVER_ERROR' } });
	});

	it('returns a generic 403 code for denied sends', async () => {
		service.sendMessage.mockRejectedValue(new ChatAccessDeniedError('private detail'));
		const result = await actions.send(actionEvent() as never);
		expect(result).toEqual({ status: 403, data: { code: 'CHAT_ACCESS_DENIED' } });
	});
});
