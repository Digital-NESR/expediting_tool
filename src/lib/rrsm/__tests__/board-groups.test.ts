import { describe, expect, it } from 'vitest';
import { groupByEntity, hasEntities, NO_ENTITY } from '@/lib/rrsm/board-groups';

const sup = (code: string, entities: string[]) => ({
  code,
  name: `Supplier ${code}`,
  lines: entities.map((entity, i) => ({ id: `${code}-${i}`, entity })),
});

describe('groupByEntity', () => {
  it('cuts across suppliers, keeping each line with its own supplier', () => {
    const groups = groupByEntity([sup('A', ['SINO', 'NPS_CMT']), sup('B', ['SINO'])]);
    expect(groups.map((g) => g.entity)).toEqual(['NPS_CMT', 'SINO']);
    const sino = groups[1];
    expect(sino.lines.map((x) => [x.line.id, x.supplier.code])).toEqual([
      ['A-0', 'A'],
      ['B-0', 'B'],
    ]);
  });

  it('puts lines without an entity in a last card instead of dropping them', () => {
    const groups = groupByEntity([sup('A', ['', 'CPVEN_CT', '  '])]);
    expect(groups.map((g) => [g.entity, g.lines.length])).toEqual([
      ['CPVEN_CT', 1],
      [NO_ENTITY, 2],
    ]);
  });
});

describe('hasEntities', () => {
  it('is false for a country whose register has none (the switch stays hidden)', () => {
    expect(hasEntities([sup('A', ['', ''])])).toBe(false);
    expect(hasEntities([sup('A', ['', 'SINO'])])).toBe(true);
  });
});
