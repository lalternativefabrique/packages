import { useState } from "react";

import { BlockEditor, PageView, addBlock, editorialBlocks, emptyPage, personBlocks, siteBlocks, type BlockCatalog, type Dataset, type EditorChoice, type PageDocument } from "../src";

const blocks: BlockCatalog = { ...siteBlocks, Prose: editorialBlocks.Prose, Picture: editorialBlocks.Picture, Quote: editorialBlocks.Quote, Cards: personBlocks.Cards };

const photo = (id: string, alt: string) => ({ url: `https://images.unsplash.com/photo-${id}?w=1400&q=80`, alt });
const row = (cells: Record<string, string>) => Object.fromEntries(Object.entries(cells).map(([key, text]) => [key, { value: text, text }]));
const offers = (label: string, lines: [string, string, string, string][]): Dataset => ({
  label,
  columns: [],
  rows: lines.map(([name, text, duration, price]) => row({ name, text, duration, price })),
});
const hours = (lines: [string, string][]): Dataset => ({ label: "Horaires", columns: [], rows: lines.map(([day, hours]) => row({ day, hours })) });

interface Trade {
  label: string;
  name: string;
  look: string;
  datasets: Record<string, Dataset>;
  page: (name: string) => [string, Record<string, unknown>][];
}

const TRADES: Record<string, Trade> = {
  salon: {
    label: "Salon, institut",
    name: "Atelier Lise",
    look: "poudre",
    datasets: {
      offers: offers("Offres", [
        ["Coupe femme", "Shampoing, coupe et coiffage.", "45 min", "42 €"],
        ["Coupe homme", "Shampoing, coupe et finitions.", "30 min", "26 €"],
        ["Couleur", "Racines ou longueurs, soin compris.", "1 h 30", "à partir de 58 €"],
        ["Balayage", "Éclaircissement fondu, à main levée.", "2 h 30", "à partir de 95 €"],
      ]),
      hours: hours([["Lundi", "Fermé"], ["Mardi au jeudi", "9 h – 18 h 30"], ["Vendredi", "9 h – 20 h"], ["Samedi", "9 h – 17 h"], ["Dimanche", "Fermé"]]),
    },
    page: (name) => [
      ["Hero", { kicker: `${name}, coiffeur à Nantes`, title: "Une coupe qui tient encore dans deux mois", text: "On prend le temps de regarder vos cheveux avant de sortir les ciseaux.", action: { label: "Nous contacter", url: "#contact" }, photo: photo("1562322140-8baeececf3df", "Une coiffeuse sèche les cheveux d’une cliente") }],
      ["Offers", { title: "Prestations", source: "offers", width: 8 }],
      ["Hours", { title: "Horaires", source: "hours", width: 4 }],
      ["Gallery", { title: "Le salon", photos: [photo("1521590832167-7bcbfaa6381f", "Les fauteuils du salon"), photo("1522337360788-8b13dee7a37e", "Cheveux longs ondulés"), photo("1560066984-138dadb4c035", "Les postes de coiffage"), photo("1562322140-8baeececf3df", "Un brushing en cours"), photo("1522337360788-8b13dee7a37e", "Un balayage de dos")] }],
      ["Faq", { title: "Avant de venir", items: [{ question: "Faut-il prendre rendez-vous ?", answer: "Oui, pour que nous ayons le temps de bien vous recevoir." }, { question: "Coiffez-vous les enfants ?", answer: "Oui, à partir de 3 ans." }] }],
      ["Contact", { title: "Nous trouver", address: "12 rue de l’Exemple\n44000 Nantes", phone: "02 40 00 00 00", email: "bonjour@exemple.fr" }],
    ],
  },
  restaurant: {
    label: "Restaurant",
    name: "La Table d’Inès",
    look: "encre",
    datasets: {
      offers: offers("Carte", [
        ["Entrée du marché", "Selon l’arrivage du matin.", "", "9 €"],
        ["Plat du jour", "Viande, poisson ou végétarien.", "", "17 €"],
        ["Grillades à partager", "Pour deux, avec deux sauces maison.", "", "38 €"],
        ["Dessert", "Fait le matin même.", "", "8 €"],
      ]),
      hours: hours([["Mardi au vendredi", "12 h – 14 h\n19 h – 22 h"], ["Samedi", "19 h – 23 h"], ["Dimanche, lundi", "Fermé"]]),
    },
    page: (name) => [
      ["Hero", { kicker: `${name}, restaurant à Lyon`, title: "On cuisine ce que le marché a de bon", text: "Une carte courte, qui change toutes les semaines.", action: { label: "Réserver par téléphone", url: "#contact" }, photo: photo("1414235077428-338989a2e8c0", "Une assiette dressée, servie à table") }],
      ["Offers", { title: "La carte", source: "offers", width: 8 }],
      ["Hours", { title: "Ouverture", source: "hours", width: 4 }],
      ["Gallery", { photos: [photo("1517248135467-4c7edcad34c4", "La salle du restaurant"), photo("1504674900247-0877df9cc836", "Trois assiettes colorées"), photo("1555939594-58d7cb561ad1", "Un plateau de grillades"), photo("1414235077428-338989a2e8c0", "Le service du soir"), photo("1504674900247-0877df9cc836", "Le plat du jour")] }],
      ["Contact", { title: "Réserver", address: "8 place de l’Exemple\n69001 Lyon", phone: "04 78 00 00 00", email: "table@exemple.fr" }],
    ],
  },
  digital: {
    label: "Produit numérique",
    name: "Pilote",
    look: "clair",
    datasets: {
      offers: offers("Offres", [
        ["Solo", "Une personne, tous les outils.", "par mois", "12 €"],
        ["Équipe", "Jusqu’à dix personnes, avec les droits de chacun.", "par mois", "49 €"],
      ]),
    },
    page: (name) => [
      ["Hero", { kicker: name, title: "Vos chiffres du mois, prêts le premier", text: "Vos ventes, vos dépenses et vos retards de paiement sur une seule page.", action: { label: "Voir les offres", url: "https://alliag.fr" }, photo: photo("1460925895917-afdab827c52f", "Un tableau de bord sur un ordinateur portable") }],
      ["Cards", { title: "Ce que vous y trouvez", items: [{ title: "Ce qui rentre", text: "Les ventes du mois, comparées au mois d’avant." }, { title: "Ce qui sort", text: "Les dépenses rangées par type, sans rien saisir." }, { title: "Qui relancer", text: "Les factures en retard, de la plus ancienne à la plus récente." }] }],
      ["Offers", { title: "Offres", source: "offers" }],
      ["Faq", { title: "Questions", items: [{ question: "Puis-je arrêter quand je veux ?", answer: "Oui, à la fin du mois en cours." }] }],
      ["Contact", { title: "Une question ?", email: "bonjour@exemple.fr" }],
    ],
  },
};

const LOOKS: Record<string, string> = { clair: "Clair", poudre: "Poudre", sauge: "Sauge", encre: "Encre" };

const siteOf = (trade: Trade, name: string): PageDocument =>
  trade.page(name.trim() || trade.name).reduce((page, [type, props], i) => addBlock(page, `${type.toLowerCase()}-${i}`, { type, props }), emptyPage(name.trim() || trade.name));

const choicesOf = (trade: Trade): EditorChoice[] => {
  const sample = Object.fromEntries(trade.page(trade.name).map(([type, { width: _, ...props }]) => [type, props]));
  const shot = photo("1517248135467-4c7edcad34c4", "Une salle");
  return [
    { type: "Hero", sample: sample.Hero, start: { title: "" } },
    { type: "Prose", sample: { title: "Notre histoire", paragraphs: ["Quelques lignes sur vous, votre façon de travailler et ce qui vous a amené là."] }, start: { title: "", paragraphs: [""] } },
    { type: "Offers", sample: sample.Offers, start: { title: String(sample.Offers.title), source: "offers" } },
    ...(trade.datasets.hours ? [{ type: "Hours", sample: sample.Hours, start: { title: "Horaires", source: "hours" } }] : []),
    { type: "Gallery", sample: sample.Gallery ?? { photos: [shot, shot, shot] }, start: { title: "", photos: [] } },
    { type: "Cards", sample: sample.Cards ?? { title: "Pourquoi nous", items: [{ title: "Une raison", text: "Ce qui vous distingue." }, { title: "Une autre", text: "En une phrase." }] }, start: { title: "", items: [{ title: "", text: "" }] } },
    { type: "Quote", sample: { text: "Une phrase que quelqu’un a vraiment dite sur vous.", author: "Son nom" }, start: { text: "", author: "" } },
    { type: "Picture", sample: { photo: shot, caption: "Une légende" }, start: {} },
    { type: "Faq", sample: sample.Faq ?? { title: "Questions", items: [{ question: "Une question fréquente ?", answer: "" }] }, start: { title: "", items: [{ question: "", answer: "" }] } },
    { type: "Contact", sample: sample.Contact, start: { title: "" } },
  ];
};

export const uploadPhoto = async (file: File) => {
  const sent = await fetch("/photos", { method: "POST", headers: { "content-type": file.type }, body: file });
  if (!sent.ok) throw new Error(`photo refused: ${sent.status}`);
  return sent.text();
};

function NewSite({ onCreate }: { onCreate: (trade: string, name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="new-site">
      <h1>Créer un site</h1>
      <label>
        Nom
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Le nom de votre activité" autoFocus />
      </label>
      <p>Choisissez votre activité : la page arrive déjà remplie, vous n’avez plus qu’à la corriger.</p>
      <ul>
        {Object.entries(TRADES).map(([id, trade]) => (
          <li key={id}>
            <div className="thumb" aria-hidden inert>
              <div data-look={trade.look}>
                <PageView page={siteOf(trade, name)} blocks={blocks} datasets={trade.datasets} />
              </div>
            </div>
            <button type="button" onClick={() => onCreate(id, name)}>
              {trade.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function EditSite({ trade, name, onLeave }: { trade: Trade; name: string; onLeave: () => void }) {
  const [page, setPage] = useState(() => siteOf(trade, name));
  const [look, setLook] = useState(trade.look);
  const [view, setView] = useState("write");
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <>
      <div className="site-bar">
        <button type="button" onClick={onLeave}>Autre activité</button>
        <div role="group" aria-label="Affichage">
          {[["write", "Écrire"], ["desktop", "Ordinateur"], ["phone", "Téléphone"]].map(([id, label]) => (
            <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>
          ))}
        </div>
        <div role="group" aria-label="Style">
          {Object.entries(LOOKS).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={look === id} onClick={() => setLook(id)}>
              <i data-look={id} /> {label}
            </button>
          ))}
        </div>
      </div>
      <div className="site-stage" data-view={view}>
        <div data-look={look}>
          {view === "write" ? (
            <BlockEditor
              spec={page.spec}
              onSpec={(spec) => setPage({ ...page, spec })}
              blocks={blocks}
              choices={choicesOf(trade)}
              datasets={trade.datasets}
              uploadPhoto={uploadPhoto}
              selected={selected}
              onSelect={setSelected}
              previewFrame={(preview) => <div data-look={look}>{preview}</div>}
              pickerDescription="Cliquez sur un bloc pour l’ajouter au site."
            />
          ) : (
            <PageView page={page} blocks={blocks} datasets={trade.datasets} />
          )}
        </div>
      </div>
    </>
  );
}

export function Site() {
  const [site, setSite] = useState<{ trade: string; name: string } | null>(null);
  if (!site) return <NewSite onCreate={(trade, name) => setSite({ trade, name })} />;
  return <EditSite trade={TRADES[site.trade]} name={site.name} onLeave={() => setSite(null)} />;
}
