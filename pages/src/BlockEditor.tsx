import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { BlockPicker } from "./BlockPicker";
import { InlineBlock } from "./blocks/inline";
import type { BlockCatalog, BlockDefinition } from "./catalog";
import { blocksOf, insertBlock, moveBlock, removeBlock, setBlock, writeAt, writeText, type Dataset, type PageSpec, type Path, type PlacedBlock } from "./document";
import { EditSlot, type PageEdit } from "./edit";
import { fieldAt } from "./field";
import { DOWN, Icon, PLUS, Tool, TRASH, UP } from "./icons";
import { TextSlot, type TextSlotProps } from "./text";
import { Written } from "./Written";

type Props = Record<string, unknown>;

/** A block a person may add: what it shows in the picker, and what it holds once added. */
export interface EditorChoice<T extends string = string> {
  type: T;
  sample: Props;
  start: Props;
  hint?: string;
}

export interface DrawnBlock<T extends string = string> {
  id: string;
  type: T;
  node: ReactNode;
}

export interface BlockEditorProps<S extends PageSpec> {
  spec: S;
  onSpec: (spec: S) => void;
  blocks: BlockCatalog;
  choices: EditorChoice<S["elements"][string]["type"]>[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  max?: number;
  /** What the blocks that name a source show. Their rows are changed where they live, never here. */
  datasets?: Record<string, Dataset>;
  /** Sends a picture to the host's storage and gives back its address. Without it, pictures cannot be changed. */
  uploadPhoto?: PageEdit["uploadPhoto"];
  /** The host's own frame holds the blocks, which then keep neither their padding nor their background. */
  layout?: (drawn: DrawnBlock<S["elements"][string]["type"]>[]) => ReactNode;
  previewFrame?: (preview: ReactNode) => ReactNode;
  pickerDescription?: string;
}

const NO_DATA: Record<string, Dataset> = {};

const placeOf = (path: Path) => path.filter((p) => typeof p === "string").join(".");

function WrittenBlock({ definition, props, data, uploadPhoto, onProps }: { definition: BlockDefinition; props: Props; data?: Dataset; uploadPhoto?: PageEdit["uploadPhoto"]; onProps: (props: Props) => void }) {
  const latest = useRef({ props, onProps });
  latest.current = { props, onProps };
  const Slot = useMemo(
    () =>
      function WrittenText({ as, path, value, className }: TextSlotProps) {
        const said = definition.texts?.[placeOf(path)];
        const { optional, max } = fieldAt(definition.props, path);
        return (
          <Written
            as={as}
            className={className}
            value={value}
            placeholder={said?.placeholder ?? definition.label}
            multiline={said?.multiline ?? false}
            max={max}
            onText={(text) => latest.current.onProps(writeText(latest.current.props, path, text, optional))}
          />
        );
      },
    [definition],
  );
  const edit = useMemo<PageEdit>(
    () => ({
      write: (path, value) => latest.current.onProps(writeAt(latest.current.props, path, value)),
      fieldAt: (path) => fieldAt(definition.props, path),
      uploadPhoto,
    }),
    [definition, uploadPhoto],
  );
  const Component = definition.component;
  return (
    <TextSlot.Provider value={Slot}>
      <EditSlot.Provider value={edit}>
        <Component props={props} data={data} />
      </EditSlot.Provider>
    </TextSlot.Provider>
  );
}

const pageLayout = (drawn: DrawnBlock[]) => (
  <div className="lp lp-page">
    <div className="lp-grid">{drawn.map((block) => block.node)}</div>
  </div>
);

/** A page written in place, block by block. The host keeps the page and saves it. */
export function BlockEditor<S extends PageSpec>({
  spec,
  onSpec,
  blocks,
  choices,
  selected,
  onSelect,
  max = Infinity,
  datasets = NO_DATA,
  uploadPhoto,
  layout,
  previewFrame = (preview) => preview,
  pickerDescription,
}: BlockEditorProps<S>) {
  const [adding, setAdding] = useState<number | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const fresh = useRef<string | null>(null);
  const placed = blocksOf(spec);
  const full = placed.length >= max;
  const inline = layout !== undefined;

  useEffect(() => {
    if (!fresh.current) return;
    editor.current?.querySelector<HTMLElement>(`[data-block="${fresh.current}"] [role=textbox]`)?.focus();
    fresh.current = null;
  }, [spec]);

  const dataOf = ({ source }: Props) => (typeof source === "string" ? datasets[source] : undefined);

  const add = (type: string) => {
    const choice = choices.find((c) => c.type === type);
    if (!choice || adding === null) return;
    const id = `${type.toLowerCase()}-${Math.random().toString(36).slice(2, 10)}`;
    fresh.current = id;
    onSpec(insertBlock(spec, adding, id, choice.type, choice.start));
    onSelect(id);
    setAdding(null);
  };

  const dressed = (node: ReactNode) => (inline ? <InlineBlock>{node}</InlineBlock> : <section className="lp-content">{node}</section>);

  const body = (block: PlacedBlock) => {
    const definition = blocks[block.type];
    if (!definition) return <p className="lp-empty">Ce bloc ne peut pas être affiché.</p>;
    return dressed(<WrittenBlock definition={definition} props={block.props} data={dataOf(block.props)} uploadPhoto={uploadPhoto} onProps={(props) => onSpec(setBlock(spec, block.id, props))} />);
  };

  const drawn = placed.map((block, index) => ({
    id: block.id,
    type: block.type,
    node: (
      <div
        key={block.id}
        data-block={block.id}
        data-inline={inline || undefined}
        data-selected={selected === block.id || undefined}
        className="lp-edited"
        style={{ "--lp-width": block.props.width } as CSSProperties}
        onClick={() => onSelect(block.id)}
        onFocusCapture={() => onSelect(block.id)}
      >
        {body(block)}
        {selected === block.id && (
          <div role="toolbar" aria-label={blocks[block.type]?.label} className="lp-tools" onClick={(e) => e.stopPropagation()}>
            <Tool label="Monter" icon={UP} disabled={index === 0} onClick={() => onSpec(moveBlock(spec, block.id, -1))} />
            <Tool label="Descendre" icon={DOWN} disabled={index === placed.length - 1} onClick={() => onSpec(moveBlock(spec, block.id, 1))} />
            <Tool label="Ajouter un bloc dessous" icon={PLUS} disabled={full} onClick={() => setAdding(index + 1)} />
            <Tool
              label="Supprimer le bloc"
              icon={TRASH}
              disabled={placed.length === 1}
              onClick={() => {
                onSpec(removeBlock(spec, block.id));
                onSelect(null);
              }}
            />
          </div>
        )}
      </div>
    ),
  }));

  return (
    <div ref={editor} className="lp-editor">
      {(layout ?? pageLayout)(drawn)}
      <button type="button" className="lp-append" disabled={full} onClick={() => setAdding(placed.length)}>
        <Icon d={PLUS} /> Ajouter un bloc
      </button>
      {adding !== null && (
        <BlockPicker
          description={pickerDescription}
          onClose={() => setAdding(null)}
          onPick={add}
          choices={choices.flatMap(({ type, sample, hint }) => {
            const definition = blocks[type];
            if (!definition) return [];
            const Component = definition.component;
            return [{ id: type, label: definition.label, hint, previewWidth: definition.previewWidth, preview: previewFrame(dressed(<Component props={sample} data={dataOf(sample)} />)) }];
          })}
        />
      )}
    </div>
  );
}
