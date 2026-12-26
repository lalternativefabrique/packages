import type { Cell, Dataset } from "../document";

const EMPTY: Cell = { value: null, text: "" };

export const cellOf = (row: Record<string, Cell>, key: string): Cell => row[key] ?? EMPTY;

export const amountOf = (cell: Cell): number => (typeof cell.value === "number" ? cell.value : 0);

export const columnOf = (data: Dataset, key: string) => data.columns.find((c) => c.key === key);

export function shareOf(cell: Cell, cells: Cell[]): number {
  const max = Math.max(0, ...cells.map(amountOf));
  return max > 0 ? Math.max(0, amountOf(cell)) / max : 0;
}
