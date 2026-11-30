/**
 * How the PR & PO page lays its lines out: one card per supplier (the default, and what the
 * supplier documents hang off), or one card per entity.
 *
 * Entity is the register line's `entity`. Kuwait's came from the rentals workbook, one sheet per
 * entity (CPVEN_CT, NPS_CMT, SINO ...), so a buyer there raises PRs entity by entity. A line with
 * no entity goes in a last card of its own rather than being dropped.
 *
 * Plain module so the grouping can be tested without rendering the board.
 */

export type BoardGrouping = 'supplier' | 'entity';

export const NO_ENTITY = 'No entity';

interface SupplierLike<L> {
  code: string;
  name: string;
  lines: L[];
}

export interface EntityGroup<S extends SupplierLike<{ entity: string }>> {
  entity: string;
  /** Each line with the supplier it belongs to, ordered by supplier and then as given. */
  lines: { line: S['lines'][number]; supplier: S }[];
}

export function groupByEntity<S extends SupplierLike<{ entity: string }>>(
  suppliers: S[],
): EntityGroup<S>[] {
  const groups = new Map<string, EntityGroup<S>>();
  for (const s of suppliers)
    for (const line of s.lines) {
      const entity = line.entity.trim() || NO_ENTITY;
      let g = groups.get(entity);
      if (!g) groups.set(entity, (g = { entity, lines: [] }));
      g.lines.push({ line, supplier: s });
    }
  return [...groups.values()].sort((a, b) =>
    a.entity === NO_ENTITY
      ? 1
      : b.entity === NO_ENTITY
        ? -1
        : a.entity.localeCompare(b.entity, 'en', { sensitivity: 'base' }),
  );
}

/** True when at least one line carries an entity, which is when the switch is worth showing. */
export function hasEntities(suppliers: SupplierLike<{ entity: string }>[]): boolean {
  return suppliers.some((s) => s.lines.some((l) => l.entity.trim() !== ''));
}
