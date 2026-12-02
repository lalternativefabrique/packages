import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ReviewChanges, ReviewCode, ReviewDiff } from "../src";
import type { CodeComment, DiffLayout, FileDiff } from "../src";
import diffs from "./diffs.json";
import "../src/review.css";
import "./styles.css";
import { CODE, PROSE } from "./samples";

type View = "code" | "diff" | "changes";
const DIFFS = diffs as unknown as Record<string, { compact: FileDiff; full: FileDiff }>;

function Playground() {
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  const [view, setView] = useState<View>("code");
  const [sample, setSample] = useState<keyof typeof CODE>("tsx");
  const [context, setContext] = useState(3);
  const [layout, setLayout] = useState<DiffLayout>("inline");
  const [unfolded, setUnfolded] = useState(false);
  const [log, setLog] = useState<string[]>([]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.classList.toggle("light", !dark);
  }, [dark]);

  const said = (line: string) => setLog((all) => [line, ...all].slice(0, 20));
  const code = CODE[sample];

  return (
    <>
      <div className="bar">
        <strong>@lalternative/review</strong>
        <label>
          Vue
          <select value={view} onChange={(e) => setView(e.target.value as View)}>
            <option value="code">ReviewCode</option>
            <option value="diff">ReviewDiff (textdiff)</option>
            <option value="changes">ReviewChanges</option>
          </select>
        </label>
        {view !== "changes" ? (
          <>
            <label>
              Fichier
              <select value={sample} onChange={(e) => setSample(e.target.value as keyof typeof CODE)}>
                {Object.entries(CODE).map(([key, c]) => (
                  <option key={key} value={key}>
                    {c.path}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Contexte
              <input type="number" min={0} max={10} value={context} onChange={(e) => setContext(Number(e.target.value))} />
            </label>
          </>
        ) : null}
        <label>
          Disposition
          <select value={layout} onChange={(e) => setLayout(e.target.value as DiffLayout)}>
            <option value="inline">Une colonne</option>
            <option value="split">Côte à côte</option>
            {view === "diff" ? (
              <>
                <option value="before">Avant</option>
                <option value="after">Après</option>
              </>
            ) : null}
          </select>
        </label>
        <button type="button" onClick={() => setDark((d) => !d)}>
          {dark ? "Thème clair" : "Thème sombre"}
        </button>
      </div>
      <main className="page">
        {view === "code" ? (
          <section className="frame">
            <h2>{code.path}</h2>
            <ReviewCode
              key={sample}
              path={code.path}
              before={code.before}
              after={code.after}
              notes={code.notes}
              context={context}
              layout={layout === "split" ? "split" : "inline"}
              onComment={async (c: CodeComment) => {
                await new Promise((r) => setTimeout(r, 300));
                said(`comment line ${c.line}: ${c.text}`);
              }}
            />
          </section>
        ) : view === "diff" ? (
          <section className="frame">
            <h2>{code.path}</h2>
            <ReviewDiff
              key={sample}
              path={code.path}
              diff={unfolded || layout === "before" || layout === "after" ? DIFFS[sample].full : DIFFS[sample].compact}
              notes={code.notes}
              layout={layout}
              onUnfold={() => setUnfolded(true)}
              onComment={async (c: CodeComment) => {
                await new Promise((r) => setTimeout(r, 300));
                said(`comment line ${c.line}: ${c.text}`);
              }}
            />
          </section>
        ) : (
          <ReviewChanges
            fields={[PROSE]}
            layout={layout === "split" ? "split" : "inline"}
            onRework={async (r) => {
              await new Promise((ok) => setTimeout(ok, 600));
              said(`rework ${r.changeId}: ${r.instruction}`);
              return `${r.proposal} (retravaillé)`;
            }}
            onApply={(texts) => said(`apply: ${JSON.stringify(texts)}`)}
            onDiscard={() => said("discard")}
          />
        )}
        {log.length > 0 && <pre className="log">{log.join("\n")}</pre>}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Playground />);
