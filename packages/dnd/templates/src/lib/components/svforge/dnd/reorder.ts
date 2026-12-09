export function reorder<T extends { id: string | number }>(
	items: T[],
	draggedId: T['id'],
	targetContainer: string | null | undefined
): T[] | null {
	if (targetContainer == null) return null;

	const fromIndex = items.findIndex((item) => item.id === draggedId);
	const toIndex = Number(targetContainer);
	if (
		fromIndex === -1 ||
		!Number.isInteger(toIndex) ||
		toIndex < 0 ||
		toIndex >= items.length ||
		fromIndex === toIndex
	) {
		return null;
	}

	const next = [...items];
	const [moved] = next.splice(fromIndex, 1);
	next.splice(toIndex, 0, moved);
	return next;
}
