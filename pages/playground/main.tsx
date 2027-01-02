import { useState } from "react";
import { createRoot } from "react-dom/client";

import "../src/pages.css";
import "./playground.css";
import { BlockEditor, BlockPicker, BlockView, PageView, addBlock, dataBlocks, editorialBlocks, emptyPage, personBlocks, type BlockCatalog, type PageElement, type PageSpec } from "../src";
import { editorialSuggestions, personSuggestions } from "./content";
import { mailBlocks, mailChoices, mailLayout, mailPreview, mailSpec } from "./mail";
import { Site, uploadPhoto } from "./site";
import { dataSuggestions, datasets, queries } from "./samples";

interface Kind {
  label: string;
  theme: string;
  blocks: BlockCatalog;
  suggestions: Record<string, Omit<PageElement, "children">>;
}

const KINDS: Record<string, Kind> = {
  donnees: { label: "Données", theme: "flat", blocks: dataBlocks, suggestions: dataSuggestions },
  personne: { label: "Personne", theme: "night", blocks: personBlocks, suggestions: personSuggestions },
  article: { label: "Article", theme: "day", blocks: editorialBlocks, suggestions: editorialSuggestions },
};

const sourcesOf = ({ props }: Omit<PageElement, "children">) => (typeof props.source === "string" ? { [props.source]: queries[props.source] } : {});

const fullPage = ({ label, suggestions }: Kind) => Object.entries(suggestions).reduce((page, [id, block]) => addBlock(page, id, block, sourcesOf(block)), emptyPage(label));

const [initialKind, initialView] = location.hash.slice(1).split("/");

const TABS = [["site", "Site"], ["mail", "Mail"], ...Object.entries(KINDS).map(([id, k]) => [id, k.label])];

function Json({ value }: { value: unknown }) {
  return (
    <details>
      <summary>JSON enregistré</summary>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}

function Mail() {
  const [spec, setSpec] = useState(mailSpec);
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <>
      <div className="mail-stage">
        <BlockEditor
          spec={spec}
          onSpec={setSpec}
          blocks={mailBlocks}
          choices={mailChoices}
          selected={selected}
          onSelect={setSelected}
          max={30}
          layout={mailLayout}
          previewFrame={mailPreview}
          pickerDescription="Clique sur un bloc pour l’ajouter au mail."
        />
      </div>
      <Json value={spec} />
    </>
  );
}

function Written({ kind }: { kind: Kind }) {
  const [page, setPage] = useState(() => fullPage(kind));
  const [writing, setWriting] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <>
      <div className="mode" role="group" aria-label="Mode">
        <button type="button" aria-pressed={writing} onClick={() => setWriting(true)}>Écrire</button>
        <button type="button" aria-pressed={!writing} onClick={() => setWriting(false)}>Aperçu</button>
      </div>
      <div className={kind.theme}>
        {writing ? (
          <BlockEditor<PageSpec>
            spec={page.spec}
            onSpec={(spec) => setPage({ ...page, spec })}
            blocks={kind.blocks}
            choices={Object.values(kind.suggestions).map(({ type, props }) => ({ type, sample: props, start: props }))}
            uploadPhoto={uploadPhoto}
            selected={selected}
            onSelect={setSelected}
            previewFrame={(preview) => <div className={kind.theme}>{preview}</div>}
            pickerDescription="Clique sur un bloc pour l’ajouter à la page."
          />
        ) : (
          <PageView page={page} blocks={kind.blocks} datasets={datasets} />
        )}
      </div>
      <Json value={page} />
    </>
  );
}

function Data({ kind }: { kind: Kind }) {
  const [page, setPage] = useState(() => fullPage(kind));
  const [picking, setPicking] = useState(initialView === "blocs");
  return (
    <>
      <button type="button" className="add" onClick={() => setPicking(true)}>Ajouter un bloc</button>
      <div className={kind.theme}>
        <PageView page={page} blocks={kind.blocks} datasets={datasets} />
      </div>
      <Json value={page} />
      {picking && (
        <BlockPicker
          onClose={() => setPicking(false)}
          onPick={(id) => {
            const block = kind.suggestions[id];
            setPage((p) => addBlock(p, crypto.randomUUID(), block, sourcesOf(block)));
            setPicking(false);
          }}
          choices={Object.entries(kind.suggestions).map(([id, block]) => ({
            id,
            label: String(block.props.title),
            hint: `${kind.blocks[block.type].label} · ${datasets[String(block.props.source)].label}`,
            previewWidth: kind.blocks[block.type].previewWidth,
            preview: <BlockView blocks={kind.blocks} element={block} datasets={datasets} />,
          }))}
        />
      )}
    </>
  );
}

function Playground() {
  const [tab, setTab] = useState(TABS.some(([id]) => id === initialKind) ? initialKind : "site");
  return (
    <main>
      <nav aria-label="Type de page">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={id === tab} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>
      {tab === "site" ? <Site /> : tab === "mail" ? <Mail /> : tab === "donnees" ? <Data kind={KINDS[tab]} /> : <Written key={tab} kind={KINDS[tab]} />}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Playground />);
