import { useContext, type ReactNode } from "react";
import { z } from "zod";

import { defineBlock, width, type BlockCatalog } from "../catalog";
import type { Dataset } from "../document";
import { AddLine, AddPhotos, EditSlot, LinkField, Photo, RemoveLine } from "../edit";
import { Icon, PLUS } from "../icons";
import { Text, useEditing } from "../text";
import { line, link, picture } from "./props";

const contentWidth = { width: width.optional() };
const destination = z.union([link, z.string().regex(/^#[a-z-]+$/)]);

const CONTACT = "#contact";

function Action({ action }: { action?: { label: string; url: string } }) {
  const edit = useContext(EditSlot);
  if (!edit)
    return (
      action && (
        <a className="lp-action" href={action.url}>
          {action.label}
        </a>
      )
    );
  if (!action)
    return (
      <button type="button" className="lp-add" onClick={() => edit.write(["action"], { label: "", url: CONTACT })}>
        <Icon d={PLUS} /> Ajouter un bouton
      </button>
    );
  return (
    <div className="lp-action-edit">
      <Text as="span" className="lp-action" path={["action", "label"]} value={action.label} />
      <LinkField path={["action", "url"]} url={action.url} contact={CONTACT} />
      <button type="button" className="lp-add" onClick={() => edit.write(["action"], undefined)}>
        Retirer le bouton
      </button>
    </div>
  );
}

/** Rows kept elsewhere in the product: the page shows them and never holds them. */
function Linked({ data, empty, children }: { data?: Dataset; empty: string; children: (rows: Dataset["rows"]) => ReactNode }) {
  const editing = useEditing();
  if (!data?.rows.length) return editing ? <p className="lp-linked">{empty}</p> : null;
  return (
    <>
      {children(data.rows)}
      {editing && <p className="lp-linked">Ces lignes viennent de « {data.label} ». Elles se changent là-bas, et la page suit.</p>}
    </>
  );
}

const Hero = defineBlock({
  family: "content",
  label: "Accueil",
  description: "Opens the site: what the place or the product is, one sentence, one button and a picture.",
  props: z.object({
    ...contentWidth,
    kicker: line(60).optional(),
    title: line(90),
    text: line(300).optional(),
    action: z.object({ label: line(40), url: destination }).optional(),
    photo: picture.optional(),
  }),
  previewWidth: 860,
  texts: {
    kicker: { placeholder: "Activité et ville" },
    title: { placeholder: "Ce que vous faites, en une phrase" },
    text: { placeholder: "Une phrase pour donner envie", multiline: true },
    "action.label": { placeholder: "Texte du bouton" },
  },
  component: ({ props }) => (
    <div className="lp-hero" data-photo={props.photo ? true : undefined}>
      <div>
        <Text className="lp-kicker" path={["kicker"]} value={props.kicker} />
        <Text as="h1" path={["title"]} value={props.title} />
        <Text className="lp-lead" path={["text"]} value={props.text} />
        <Action action={props.action} />
      </div>
      <Photo photo={props.photo} path={["photo"]} />
    </div>
  ),
});

const Gallery = defineBlock({
  family: "content",
  label: "Galerie photos",
  description: "Up to five pictures the person gave, the first one larger.",
  props: z.object({ ...contentWidth, title: line(120).optional(), photos: z.array(picture).min(1).max(5) }),
  previewWidth: 760,
  texts: { title: { placeholder: "Titre, facultatif" } },
  component: ({ props }) => (
    <>
      <Text as="h2" path={["title"]} value={props.title} />
      <ul className="lp-gallery">
        {(props.photos ?? []).map((photo, i) => (
          <li key={i}>
            <Photo photo={photo} path={["photos", i]} count={props.photos.length} />
          </li>
        ))}
      </ul>
      <AddPhotos path={["photos"]} photos={props.photos} />
    </>
  ),
});

const Offers = defineBlock({
  family: "content",
  label: "Prestations et prix",
  description: "The offers of the product with their price, read from the source. Never write a price yourself.",
  props: z.object({ ...contentWidth, title: line(120).optional(), source: z.string().min(1) }),
  previewWidth: 640,
  texts: { title: { placeholder: "Titre" } },
  component: ({ props, data }) => (
    <>
      <Text as="h2" path={["title"]} value={props.title} />
      <Linked data={data} empty="Aucune offre pour l’instant. Le bloc reste caché sur le site.">
        {(rows) => (
          <ul className="lp-offers">
            {rows.map((row, i) => (
              <li key={i}>
                <h3>{row.name?.text}</h3>
                <b>{row.price?.text}</b>
                <p>{row.text?.text}</p>
                <span className="lp-when">{row.duration?.text}</span>
              </li>
            ))}
          </ul>
        )}
      </Linked>
    </>
  ),
});

const Hours = defineBlock({
  family: "content",
  label: "Horaires",
  description: "Opening hours, read from the source.",
  props: z.object({ ...contentWidth, title: line(120).optional(), source: z.string().min(1) }),
  previewWidth: 520,
  texts: { title: { placeholder: "Titre" } },
  component: ({ props, data }) => (
    <>
      <Text as="h2" path={["title"]} value={props.title} />
      <Linked data={data} empty="Aucun horaire pour l’instant. Le bloc reste caché sur le site.">
        {(rows) => (
          <dl className="lp-hours">
            {rows.map((row, i) => (
              <div key={i}>
                <dt>{row.day?.text}</dt>
                <dd>{row.hours?.text}</dd>
              </div>
            ))}
          </dl>
        )}
      </Linked>
    </>
  ),
});

function Questions({ items }: { items: { question: string; answer: string }[] }) {
  const editing = useEditing();
  return (
    <>
      <div className="lp-faq">
        {items.map((item, i) =>
          editing ? (
            <div key={i} className="lp-answered">
              <Text as="h3" path={["items", i, "question"]} value={item.question} />
              <Text path={["items", i, "answer"]} value={item.answer} />
              <RemoveLine path={["items", i]} count={items.length} label="Supprimer la question" />
            </div>
          ) : (
            <details key={i}>
              <summary>{item.question}</summary>
              <p>{item.answer}</p>
            </details>
          ),
        )}
      </div>
      <AddLine path={["items"]} items={items} blank={{ question: "", answer: "" }} label="Ajouter une question" />
    </>
  );
}

const Faq = defineBlock({
  family: "content",
  label: "Questions fréquentes",
  description: "Questions people ask, with the answers the person gave.",
  props: z.object({ ...contentWidth, title: line(120).optional(), items: z.array(z.object({ question: line(160), answer: line(1000) })).min(1).max(12) }),
  previewWidth: 640,
  texts: { title: { placeholder: "Titre" }, "items.question": { placeholder: "Une question" }, "items.answer": { placeholder: "Votre réponse", multiline: true } },
  component: ({ props }) => (
    <>
      <Text as="h2" path={["title"]} value={props.title} />
      <Questions items={props.items} />
    </>
  ),
});

function Reach({ address, phone, email }: { address?: string; phone?: string; email?: string }) {
  const editing = useEditing();
  return (
    <address>
      <Text path={["address"]} value={address} />
      {editing ? <Text path={["phone"]} value={phone} /> : phone && <a href={`tel:${phone.replace(/[^+\d]/g, "")}`}>{phone}</a>}
      {editing ? <Text path={["email"]} value={email} /> : email && <a href={`mailto:${email}`}>{email}</a>}
    </address>
  );
}

const Contact = defineBlock({
  family: "content",
  label: "Contact",
  description: "How to reach the person: address, phone and e-mail they gave.",
  props: z.object({ ...contentWidth, title: line(120).optional(), address: line(300).optional(), phone: line(30).optional(), email: line(200).optional() }),
  previewWidth: 520,
  texts: {
    title: { placeholder: "Titre" },
    address: { placeholder: "Adresse, facultative", multiline: true },
    phone: { placeholder: "Téléphone, facultatif" },
    email: { placeholder: "E-mail, facultatif" },
  },
  component: ({ props }) => (
    <div className="lp-contact" id="contact">
      <Text as="h2" path={["title"]} value={props.title} />
      <Reach address={props.address} phone={props.phone} email={props.email} />
    </div>
  ),
});

export const siteBlocks: BlockCatalog = { Hero, Gallery, Offers, Hours, Faq, Contact };
