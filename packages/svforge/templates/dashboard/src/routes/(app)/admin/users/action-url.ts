export function userActionHref(url: { searchParams: { toString: () => string } }, action: string): string {
	const query = url.searchParams.toString();
	return `${query ? `?${query}&` : '?'}?/${action}`;
}
