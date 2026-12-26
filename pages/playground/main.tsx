import { useState } from "react";
import { createRoot } from "react-dom/client";

import "../src/pages.css";
import "./playground.css";
import { BlockPicker, BlockView, PageView, addBlock, dataBlocks, editorialBlocks, emptyPage, personBlocks, type BlockCatalog, type PageElement } from "../src";
import { editorialSuggestions, personSuggestions } from "./content";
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

function Playground() {
  const [kindId, setKindId] = useState(initialKind in KINDS ? initialKind : "donnees");
  const [pages, setPages] = useState(() => Object.fromEntries(Object.entries(KINDS).map(([id, kind]) => [id, fullPage(kind)])));
  const [picking, setPicking] = useState(initialView === "blocs");
  const kind = KINDS[kindId];

  const pick = (id: string) => {
    const block = kind.suggestions[id];
    setPages((all) => ({ ...all, [kindId]: addBlock(all[kindId], crypto.randomUUID(), block, sourcesOf(block)) }));
    setPicking(false);
  };

  return (
    <main>
      <nav aria-label="Type de page">
        {Object.entries(KINDS).map(([id, k]) => (
          <button key={id} type="button" aria-pressed={id === kindId} onClick={() => setKindId(id)}>
            {k.label}
          </button>
        ))}
        <button type="button" className="add" onClick={() => setPicking(true)}>
          Ajouter un bloc
        </button>
      </nav>
      <div className={kind.theme}>
        <PageView page={pages[kindId]} blocks={kind.blocks} datasets={datasets} />
      </div>
      <details>
        <summary>JSON enregistré</summary>
        <pre>{JSON.stringify(pages[kindId], null, 2)}</pre>
      </details>
      {picking && (
        <BlockPicker
          description="Voici ce que chaque bloc donne sur votre page. Cliquez pour l’ajouter."
          onPick={pick}
          onClose={() => setPicking(false)}
          choices={Object.entries(kind.suggestions).map(([id, block]) => {
            const { label, previewWidth, family } = kind.blocks[block.type];
            return {
              id,
              label: family === "data" ? String(block.props.title) : label,
              hint: family === "data" ? `${label} · ${datasets[String(block.props.source)].label}` : "",
              previewWidth,
              preview: (
                <div className={kind.theme}>
                  <BlockView blocks={kind.blocks} element={block} datasets={datasets} />
                </div>
              ),
            };
          })}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Playground />);
