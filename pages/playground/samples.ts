import type { BlockWidth, Column, Dataset, PageElement, SourceQuery } from "../src";

const text = (value: string) => ({ value, text: value });
const count = (value: number) => ({ value, text: String(value) });

const dataset = (label: string, columns: Column[], rows: Dataset["rows"]): Dataset => ({ label, columns, rows });

const total = (value: number) => dataset("Clients", [{ key: "total", label: "Total", kind: "number" }], [{ total: count(value) }]);

const counted = (rows: [string, number][]) =>
  dataset(
    "Clients",
    [
      { key: "label", label: "Libellé", kind: "text" },
      { key: "total", label: "Total", kind: "number" },
    ],
    rows.map(([label, value]) => ({ label: text(label), total: count(value) })),
  );

const listed = (label: string, rows: [string, string][]) =>
  dataset(
    label,
    [
      { key: "name", label: "Nom", kind: "text" },
      { key: "when", label: "Quand", kind: "date" },
    ],
    rows.map(([name, when]) => ({ name: text(name), when: text(when) })),
  );

const PROSPECTS = [
  ["Claire Morel", "Atelier Morel", "À rappeler", "En retard, 22 déc."],
  ["Yanis Haddad", "Studio Haddad", "À rappeler", "Lun. 28 déc."],
  ["Inès Caron", "Maison Caron", "Intéressé", "Mar. 29 déc."],
  ["Paul Besson", "Besson & Fils", "Nouveau", "Mer. 30 déc."],
  ["Lina Costa", "Costa Conseil", "Intéressé", "Lun. 4 janv."],
  ["Hugo Perrin", "Perrin Bois", "Nouveau", "Mar. 5 janv."],
];

export const datasets: Record<string, Dataset> = {
  due: total(4),
  open: total(6),
  stages: counted([["Nouveau", 2], ["À rappeler", 2], ["Intéressé", 2], ["Converti", 1]]),
  months: counted([["Sept.", 1], ["Oct.", 2], ["Nov.", 3], ["Déc.", 4]]),
  prospects: dataset(
    "Clients",
    [
      { key: "name", label: "Prospect", kind: "text" },
      { key: "company", label: "Entreprise", kind: "text" },
      { key: "status", label: "Étape", kind: "status" },
      { key: "next", label: "Prochaine relance", kind: "date" },
    ],
    PROSPECTS.map(([name, company, status, next]) => ({
      name: text(name),
      company: text(company),
      status: text(status),
      next: { ...text(next), ...(next.startsWith("En retard") ? { tone: "late" as const } : {}) },
    })),
  ),
  tasks: listed("À faire", [["Finir le prototype", "28 déc."], ["Relire la page d’accueil", "30 déc."], ["Préparer la démonstration", "4 janv."]]),
  agenda: listed("Agenda", [["Réunion produit", "Lun. 28, 10 h"], ["Point avec l’équipe", "Mer. 30, 14 h"], ["Essai avec un client", "Mar. 5, 9 h 30"]]),
};

export const queries: Record<string, SourceQuery> = {
  due: { query: "prospects.count", params: { due: "week" } },
  open: { query: "prospects.count", params: { open: true } },
  stages: { query: "prospects.count_by_status", params: {} },
  months: { query: "prospects.count_by_month", params: { months: 4 } },
  prospects: { query: "prospects.list", params: { limit: 6 } },
  tasks: { query: "tasks.list", params: {} },
  agenda: { query: "agenda.upcoming", params: {} },
};

const block = (type: string, source: string, title: string, width: BlockWidth, props: Record<string, unknown>): Omit<PageElement, "children"> => ({
  type,
  props: { title, source, width, ...props },
});

export const dataSuggestions: Record<string, Omit<PageElement, "children">> = {
  due: block("Stat", "due", "À relancer cette semaine", 6, { value: "total" }),
  open: block("Stat", "open", "Prospects en cours", 6, { value: "total" }),
  stages: block("BarChart", "stages", "Prospects par étape", 6, { label: "label", value: "total" }),
  months: block("ColumnChart", "months", "Nouveaux prospects par mois", 6, { label: "label", value: "total" }),
  prospects: block("Table", "prospects", "Qui relancer, dans l’ordre", 12, { columns: ["name", "company", "status", "next"] }),
  board: block("Board", "prospects", "Prospects en colonnes", 12, { lane: "status", name: "name", detail: "company" }),
  tasks: block("List", "tasks", "Tâches du lancement", 6, { name: "name", detail: "when" }),
  agenda: block("List", "agenda", "Prochains rendez-vous", 6, { name: "name", detail: "when" }),
};
