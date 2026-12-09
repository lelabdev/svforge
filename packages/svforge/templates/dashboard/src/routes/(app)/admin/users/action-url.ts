export function userActionHref(url: { searchParams: { get: (name: string) => string | null } }, action: string): string {
	const params = new URLSearchParams();
	for (const key of ['q', 'page']) {
		const value = url.searchParams.get(key);
		if (value !== null) params.set(key, value);
	}
	const query = params.toString();
	return `?/${action}${query ? `&${query}` : ''}`;
}
