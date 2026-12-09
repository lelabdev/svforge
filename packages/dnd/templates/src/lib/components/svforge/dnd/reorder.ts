export function reorder<T extends { id: string | number }>(
	items: T[],
	draggedId: T['id'],
	targetContainer: string | null | undefined,
	dropPosition: 'before' | 'after' | null
): T[] | null {
	if (targetContainer == null || !/^\d+$/.test(targetContainer)) return null;

	const fromIndex = items.findIndex((item) => item.id === draggedId);
	const targetIndex = Number(targetContainer);
	if (fromIndex === -1 || targetIndex < 0 || targetIndex >= items.length) return null;

	let toIndex = targetIndex + (dropPosition === 'after' ? 1 : 0);
	if (fromIndex < toIndex) toIndex--;
	if (fromIndex === toIndex) return null;

	const next = [...items];
	const [moved] = next.splice(fromIndex, 1);
	next.splice(toIndex, 0, moved);
	return next;
}
