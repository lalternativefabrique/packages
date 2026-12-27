import { z } from "zod";

import { dataBlockProps, defineBlock, type BlockCatalog } from "../catalog";
import type { Dataset } from "../document";
import { cellOf, columnOf, shareOf } from "./cells";

const LABELLED_COLUMNS = 8;
const column = z.string().min(1);
const chartProps = z.object({ ...dataBlockProps, label: column, value: column });

const NONE: Dataset = { label: "", columns: [], rows: [] };

const Empty = () => <p className="lp-empty">Aucune donnée pour le moment.</p>;

const Stat = defineBlock({
  family: "data",
  label: "Chiffre",
  description: "One headline figure, read from the first row of the source.",
  props: z.object({ ...dataBlockProps, value: column }),
  previewWidth: 240,
  component: ({ props, data = NONE }) => {
    const row = data.rows[0];
    return row ? <p className="lp-stat">{cellOf(row, props.value).text}</p> : <Empty />;
  },
});

const BarChart = defineBlock({
  family: "data",
  label: "Barres",
  description: "Compares one figure across categories, such as prospects by stage.",
  props: chartProps,
  previewWidth: 380,
  component: ({ props, data = NONE }) => {
    const values = data.rows.map((r) => cellOf(r, props.value));
    if (values.length === 0) return <Empty />;
    return (
      <ul className="lp-bars">
        {data.rows.map((row, i) => (
          <li key={i}>
            <span>{cellOf(row, props.label).text}</span>
            <span className="lp-bar-track">
              <i style={{ width: `${shareOf(values[i], values) * 100}%` }} />
            </span>
            <b>{values[i].text}</b>
          </li>
        ))}
      </ul>
    );
  },
});

const ColumnChart = defineBlock({
  family: "data",
  label: "Évolution",
  description: "Shows how one figure changes over time, one column per period, oldest first.",
  props: chartProps,
  previewWidth: 380,
  component: ({ props, data = NONE }) => {
    const values = data.rows.map((r) => cellOf(r, props.value));
    if (values.length === 0) return <Empty />;
    return (
      <ul className="lp-columns" data-dense={values.length > LABELLED_COLUMNS || undefined}>
        {data.rows.map((row, i) => (
          <li key={i} title={`${cellOf(row, props.label).text} : ${values[i].text}`}>
            <span className="lp-column">
              <b>{values[i].text}</b>
              <i style={{ height: `${shareOf(values[i], values) * 100}%` }} />
            </span>
            <span className="lp-period">{cellOf(row, props.label).text}</span>
          </li>
        ))}
      </ul>
    );
  },
});

const Table = defineBlock({
  family: "data",
  label: "Tableau",
  description: "Rows of the source with the chosen columns, in the order the source returns them.",
  props: z.object({ ...dataBlockProps, columns: z.array(column).min(1).max(12) }),
  previewWidth: 600,
  component: ({ props, data = NONE }) => {
    if (data.rows.length === 0) return <Empty />;
    const columns = props.columns.flatMap((key) => columnOf(data, key) ?? []);
    return (
      <div className="lp-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" data-kind={c.kind}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row, i) => (
              <tr key={i}>
                {columns.map((c) => {
                  const cell = cellOf(row, c.key);
                  return (
                    <td key={c.key} data-kind={c.kind} data-tone={cell.tone}>
                      {c.kind === "status" && cell.text ? <span className="lp-tag">{cell.text}</span> : cell.text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  },
});

const Board = defineBlock({
  family: "data",
  label: "Colonnes",
  description: "Rows grouped in one lane per value of a column, such as prospects by stage. Read only.",
  props: z.object({ ...dataBlockProps, lane: column, name: column, detail: column.optional() }),
  previewWidth: 600,
  component: ({ props, data = NONE }) => {
    if (data.rows.length === 0) return <Empty />;
    const lanes = [...new Set(data.rows.map((r) => cellOf(r, props.lane).text))];
    return (
      <div className="lp-scroll">
        <div className="lp-board">
          {lanes.map((lane) => (
            <section key={lane} aria-label={lane}>
              <h4>{lane}</h4>
              <ul>
                {data.rows
                  .filter((r) => cellOf(r, props.lane).text === lane)
                  .map((row, i) => (
                    <li key={i}>
                      {cellOf(row, props.name).text}
                      {props.detail && <span>{cellOf(row, props.detail).text}</span>}
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    );
  },
});

const List = defineBlock({
  family: "data",
  label: "Liste",
  description: "Short list with a name and one detail, such as tasks and their due date.",
  props: z.object({ ...dataBlockProps, name: column, detail: column.optional() }),
  previewWidth: 380,
  component: ({ props, data = NONE }) => {
    if (data.rows.length === 0) return <Empty />;
    return (
      <ul className="lp-list">
        {data.rows.map((row, i) => (
          <li key={i}>
            {cellOf(row, props.name).text}
            {props.detail && <span data-tone={cellOf(row, props.detail).tone}>{cellOf(row, props.detail).text}</span>}
          </li>
        ))}
      </ul>
    );
  },
});

export const dataBlocks: BlockCatalog = { Stat, BarChart, ColumnChart, Table, Board, List };
