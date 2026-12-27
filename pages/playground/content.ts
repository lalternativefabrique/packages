import type { PageElement } from "../src";

type Block = Omit<PageElement, "children">;

const photo = (id: string, alt: string) => ({ url: `https://images.unsplash.com/${id}?w=1200&q=80`, alt });

export const personSuggestions: Record<string, Block> = {
  intro: {
    type: "PersonIntro",
    props: {
      name: "Camille Roux",
      role: "Développeuse web à Lille",
      text: "Je crée des sites et des applications pour les associations et les petites entreprises. Dix ans de code, toujours au plus simple.",
      photo: photo("photo-1494790108377-be9c29b29330", "Portrait de Camille Roux"),
      links: [{ label: "LinkedIn", url: "https://www.linkedin.com/in/camille-roux" }, { label: "GitHub", url: "https://github.com/camille-roux" }],
    },
  },
  figures: { type: "KeyFigures", props: { items: [{ value: "10 ans", label: "de développement" }, { value: "42", label: "projets livrés" }, { value: "18", label: "associations accompagnées" }] } },
  timeline: {
    type: "Timeline",
    props: {
      title: "Parcours",
      items: [
        { period: "Depuis 2021", title: "Développeuse indépendante", place: "Lille", text: "Sites et outils internes pour des associations du Nord." },
        { period: "2017 à 2021", title: "Responsable technique", place: "Coopérative Vélo Nord", text: "Réservation de vélos cargo, de la première version à dix villes." },
        { period: "2015 à 2017", title: "Développeuse", place: "Agence Tandem" },
      ],
    },
  },
  cards: {
    type: "Cards",
    props: {
      title: "Ce que je peux faire pour vous",
      items: [
        { title: "Créer votre site", text: "Clair, rapide et facile à mettre à jour sans moi.", tags: ["Site vitrine", "Accessibilité"] },
        { title: "Reprendre un projet", text: "Remettre d’aplomb une application qui n’avance plus.", tags: ["Audit", "Refonte"] },
        { title: "Former votre équipe", text: "Deux jours pour gérer votre site en autonomie.", tags: ["Formation"] },
      ],
    },
  },
};

export const editorialSuggestions: Record<string, Block> = {
  header: {
    type: "ArticleHeader",
    props: {
      kicker: "Reportage",
      title: "À Lille, un atelier redonne vie aux vélos oubliés",
      standfirst: "Chaque samedi, des bénévoles réparent ce que d’autres allaient jeter. En trois ans, le lieu est devenu un point de rencontre du quartier.",
      author: "Inès Caron",
      date: "26 décembre 2026",
      photo: photo("photo-1485965120184-e220f721d03e", "Un vélo posé contre un mur"),
    },
  },
  prose: {
    type: "Prose",
    props: {
      title: "Réparer plutôt que jeter",
      paragraphs: [
        "Il est neuf heures et la porte est déjà ouverte. Sur l’établi, une roue voilée attend son tour entre deux tasses de café.",
        "Ici, personne ne répare à la place des autres. On prête les outils, on montre le geste, puis on laisse faire.",
      ],
    },
  },
  quote: { type: "Quote", props: { text: "On vient pour un frein, on reste pour les gens.", author: "Paul Besson", role: "Bénévole depuis l’ouverture" } },
  picture: { type: "Picture", props: { photo: photo("photo-1532298229144-0ec0c57515c7", "Un vélo dans un atelier"), caption: "Les pièces récupérées servent aux réparations suivantes.", credit: "Unsplash" } },
  aside: { type: "Sidebar", props: { title: "Venir à l’atelier", points: ["Ouvert le samedi, de 9 h à 13 h", "Outils prêtés sur place", "Prix libre"] } },
  articles: {
    type: "ArticleList",
    props: {
      title: "À lire ensuite",
      items: [
        { title: "La ville teste les livraisons à vélo", date: "18 décembre 2026", url: "https://example.com/livraisons", text: "Six commerçants ont laissé leur camionnette au garage." },
        { title: "Apprendre à rouler à tout âge", date: "4 décembre 2026", url: "https://example.com/apprendre" },
      ],
    },
  },
};
