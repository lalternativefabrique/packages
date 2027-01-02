import { createContext, useContext, useRef, useState } from "react";

import type { Path } from "./document";
import type { Field } from "./field";
import { Icon, PICTURE, PLUS, Tool, TRASH } from "./icons";

export interface PageEdit {
  /** Writes a value at a place in the block's props; undefined takes it out. */
  write: (path: Path, value: unknown) => void;
  fieldAt: (path: Path) => Field;
  /** Sends a picture to the host's storage and gives back its address. */
  uploadPhoto?: (file: File) => Promise<string>;
}

export const EditSlot = createContext<PageEdit | null>(null);

interface Picture {
  url: string;
  alt: string;
}

const isHttps = (url: string) => /^https:\/\/[^\s/]+\.[^\s]+$/.test(url);
const asAddress = (typed: string) => (/^[a-z][a-z\d+.-]*:|^[#/]/i.test(typed) ? typed : `https://${typed}`);

export function RemoveLine({ path, count, label }: { path: Path; count: number; label: string }) {
  const edit = useContext(EditSlot);
  if (!edit) return null;
  const least = edit.fieldAt(path.slice(0, -1)).min;
  return (
    <span className="lp-tools lp-line-tools">
      <Tool label={label} icon={TRASH} disabled={count <= least} onClick={() => edit.write(path, undefined)} />
    </span>
  );
}

export function AddLine({ path, items = [], blank, label }: { path: Path; items?: unknown[]; blank: unknown; label: string }) {
  const edit = useContext(EditSlot);
  if (!edit || items.length >= edit.fieldAt(path).max) return null;
  return (
    <button type="button" className="lp-add" onClick={() => edit.write(path, [...items, blank])}>
      <Icon d={PLUS} /> {label}
    </button>
  );
}

function usePhotoChoice(onPhotos: (urls: string[]) => void) {
  const upload = useContext(EditSlot)?.uploadPhoto;
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");
  const send = async (files: File[]) => {
    if (!upload || files.length === 0) return;
    setState("sending");
    try {
      onPhotos(await Promise.all(files.map(upload)));
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  const field = (multiple: boolean) => (
    <input
      ref={input}
      type="file"
      accept="image/*"
      multiple={multiple}
      hidden
      aria-label="Choisir une photo"
      onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = "";
        void send(files);
      }}
    />
  );
  const said = state === "sending" ? "Envoi de la photo…" : state === "failed" ? "La photo n’a pas pu être envoyée. Réessayez." : null;
  return { allowed: upload !== undefined, sending: state === "sending", said, field, open: () => input.current?.click() };
}

const Said = ({ text }: { text: string | null }) => (text ? <span role="status" className="lp-said">{text}</span> : null);

export function AddPhotos({ path, photos = [] }: { path: Path; photos?: Picture[] }) {
  const edit = useContext(EditSlot);
  const list = edit?.fieldAt(path).list ?? false;
  const room = list && edit ? edit.fieldAt(path).max - photos.length : 1;
  const choice = usePhotoChoice((urls) => {
    const added = urls.slice(0, room).map((url) => ({ url, alt: "" }));
    edit?.write(path, list ? [...photos, ...added] : added[0]);
  });
  if (!edit || !choice.allowed || room <= 0) return null;
  return (
    <span className="lp-add-photo">
      <button type="button" className="lp-add" disabled={choice.sending} onClick={choice.open}>
        <Icon d={PICTURE} /> {list ? "Ajouter des photos" : "Ajouter une photo"}
      </button>
      {choice.field(list)}
      <Said text={choice.said} />
    </span>
  );
}

function EditedPhoto({ edit, photo, path, count }: { edit: PageEdit; photo: Picture; path: Path; count?: number }) {
  const choice = usePhotoChoice(([url]) => edit.write(path, { url, alt: "" }));
  const removable = count === undefined ? edit.fieldAt(path).optional : count > edit.fieldAt(path.slice(0, -1)).min;
  return (
    <span className="lp-photo">
      <img src={photo.url} alt={photo.alt} />
      <span className="lp-tools lp-photo-tools">
        {choice.allowed && <Tool label="Changer la photo" icon={PICTURE} disabled={choice.sending} onClick={choice.open} />}
        {removable && <Tool label="Retirer la photo" icon={TRASH} onClick={() => edit.write(path, undefined)} />}
      </span>
      {choice.field(false)}
      <input
        className="lp-alt"
        value={photo.alt}
        maxLength={250}
        placeholder="Décrivez la photo en quelques mots"
        aria-label="Description de la photo"
        title="Lue aux personnes qui ne voient pas la photo"
        onChange={(e) => edit.write(path, { ...photo, alt: e.target.value })}
      />
      <Said text={choice.said} />
    </span>
  );
}

/** A picture of the page. Given no photo, an editor offers to add one and the page shows nothing. */
export function Photo({ photo, path, count }: { photo?: Picture; path: Path; count?: number }) {
  const edit = useContext(EditSlot);
  if (!photo) return <AddPhotos path={path} />;
  if (edit) return <EditedPhoto edit={edit} photo={photo} path={path} count={count} />;
  return <img src={photo.url} alt={photo.alt} loading="lazy" />;
}

/** Where a button or a link leads. Only a complete address is written to the page. */
export function LinkField({ path, url, contact }: { path: Path; url: string; contact?: string }) {
  const edit = useContext(EditSlot);
  const [typed, setTyped] = useState<string | null>(null);
  if (!edit) return null;
  const toContact = contact !== undefined && typed === null && url === contact;
  const shown = typed ?? (url === contact ? "" : url);
  const wrong = typed !== null && !isHttps(asAddress(typed.trim()));
  return (
    <span className="lp-link-field">
      {contact !== undefined && (
        <select
          aria-label="Où mène le bouton"
          value={toContact ? "contact" : "web"}
          onChange={(e) => {
            if (e.target.value === "web") return setTyped("");
            setTyped(null);
            edit.write(path, contact);
          }}
        >
          <option value="contact">Mène au bloc Contact</option>
          <option value="web">Mène à une adresse web</option>
        </select>
      )}
      {!toContact && (
        <input
          inputMode="url"
          aria-label="Adresse du lien"
          aria-invalid={wrong}
          placeholder="exemple.fr/page"
          value={shown}
          onChange={(e) => {
            setTyped(e.target.value);
            const address = asAddress(e.target.value.trim());
            if (isHttps(address)) edit.write(path, address);
          }}
          onBlur={() => !wrong && setTyped(null)}
        />
      )}
      {wrong && <span role="status" className="lp-said">{typed ? "Adresse incomplète, par exemple exemple.fr." : "Écrivez l’adresse où mène ce lien."}</span>}
    </span>
  );
}
