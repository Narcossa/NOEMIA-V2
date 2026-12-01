// Parcours « Tuto – Aide » : réglages guidés juste après la connexion, puis prise en main.
// Une seule définition, servie à l'iPhone et à l'appli Windows (GET /api/onboarding) ; les réponses
// sont rangées dans settings.persona et façonnent la façon de parler de NOÉMIA (personaBlock).

type Option = { value: string; label: string; hint?: string };
export type Step =
  | { id: string; kind: "intro"; title: string; say: string; body: string }
  | { id: string; kind: "choice"; key: string; title: string; say: string; options: Option[]; default: string }
  | { id: string; kind: "text"; key: string; title: string; say: string; placeholder: string; optional?: boolean }
  | { id: string; kind: "voice"; title: string; say: string }
  | { id: string; kind: "permissions"; title: string; say: string; body: string }
  | { id: string; kind: "tutorial"; title: string; say: string; tips: { icon: string; title: string; body: string; device?: "ios" | "web" }[] }
  | { id: string; kind: "done"; title: string; say: string; body: string; tryPhrase: string };

export const STEPS: Step[] = [
  { id: "bienvenue", kind: "intro", title: "Faisons connaissance",
    say: "Avant de commencer, j'aimerais apprendre à te connaître. Ça prend deux minutes, et tu pourras tout changer plus tard.",
    body: "Quelques questions pour que je parle comme tu aimes, puis une courte prise en main. Tout reste modifiable dans Profil › Tuto et aide." },
  { id: "surnom", kind: "text", key: "surnom", title: "Comment veux-tu que je t'appelle ?",
    say: "Comment veux-tu que je t'appelle ?", placeholder: "Ton prénom ou un surnom" },
  { id: "adresse", kind: "choice", key: "adresse", title: "On se tutoie ?", say: "On se tutoie, ou tu préfères le vouvoiement ?", default: "tu",
    options: [{ value: "tu", label: "On se tutoie" }, { value: "vous", label: "Vouvoiement" }] },
  { id: "ton", kind: "choice", key: "ton", title: "Quel ton me va le mieux ?", say: "Quel ton préfères-tu que j'adopte ?", default: "chaleureux",
    options: [
      { value: "chaleureux", label: "Chaleureuse et apaisante", hint: "Douce, attentionnée, rassurante" },
      { value: "pro", label: "Professionnelle", hint: "Sobre, précise, comme une assistante de direction" },
      { value: "complice", label: "Complice et taquine", hint: "Familière, joueuse, avec du répondant" },
      { value: "direct", label: "Directe et efficace", hint: "Droit au but, zéro détour" },
    ] },
  { id: "humour", kind: "choice", key: "humour", title: "Et l'humour ?", say: "Et côté humour, je me lâche ou je reste sérieuse ?", default: "un_peu",
    options: [{ value: "jamais", label: "Jamais" }, { value: "un_peu", label: "Un peu" }, { value: "souvent", label: "Volontiers" }] },
  { id: "longueur", kind: "choice", key: "longueur", title: "Mes réponses doivent être…", say: "Tu préfères des réponses très courtes, ou plus détaillées ?", default: "equilibre",
    options: [
      { value: "breve", label: "Très brèves", hint: "Une phrase quand c'est possible" },
      { value: "equilibre", label: "Équilibrées", hint: "Une à trois phrases" },
      { value: "detaille", label: "Détaillées", hint: "J'explique et je propose plus" },
    ] },
  { id: "voix", kind: "voice", title: "Choisis ma voix", say: "Voici ma voix. Tu peux en essayer d'autres et régler ma vitesse." },
  { id: "activite", kind: "text", key: "activite", title: "Parle-moi de ton activité",
    say: "Parle-moi un peu de ton travail : ce que tu fais, avec qui, ce qui compte le plus.",
    placeholder: "Ex. : designer d'espace chez NOEM, chantiers de rénovation, clients particuliers, artisans…", optional: true },
  { id: "proches", kind: "text", key: "proches", title: "Qui dois-je connaître ?",
    say: "Qui sont les personnes importantes : clients, artisans, proches ?",
    placeholder: "Ex. : Mme Thomas et M. Mouchel (clients), Bastien (frère), Matisse…", optional: true },
  { id: "vocabulaire", kind: "text", key: "vocabulaire", title: "Ton vocabulaire",
    say: "Y a-t-il des mots ou des expressions que tu aimes, ou que je dois éviter ?",
    placeholder: "Ex. : dis « chantier » plutôt que « projet », évite « super », j'aime « nickel »", optional: true },
  { id: "agenda", kind: "choice", key: "agenda", title: "Tes rendez-vous",
    say: "Quand je crée un rendez-vous, je le range dans l'agenda de sa catégorie ?", default: "categories",
    options: [
      { value: "categories", label: "Par catégorie NOEM", hint: "RDV clients, Réunions, Admin, Santé, Famille… avec rappel 30 min avant" },
      { value: "principal", label: "Agenda principal", hint: "Tout au même endroit" },
    ] },
  { id: "confirmation", kind: "choice", key: "confirmation", title: "Avant d'agir…", say: "Avant d'agir pour toi, je te demande toujours ton accord ?", default: "toujours",
    options: [
      { value: "toujours", label: "Toujours me demander", hint: "Rendez-vous, emails, tâches, connecteurs" },
      { value: "sensible", label: "Seulement pour envoyer ou supprimer", hint: "Je crée les tâches et rappels directement" },
    ] },
  { id: "permissions", kind: "permissions", title: "Mes accès", say: "Pour t'aider vraiment, j'ai besoin de quelques autorisations.",
    body: "Micro et reconnaissance vocale pour t'écouter, notifications pour tes rappels, agenda et position pour mieux t'organiser. Tu peux tout retirer plus tard." },
  { id: "tuto", kind: "tutorial", title: "Comment me parler", say: "Voici l'essentiel pour bien t'entendre avec moi.",
    tips: [
      { icon: "mic", title: "Touche le micro et parle", body: "Parle naturellement, comme à quelqu'un. Je réponds, puis je t'écoute à nouveau : c'est une vraie conversation." },
      { icon: "hand", title: "Coupe-moi la parole", body: "Touche le micro pendant que je parle pour m'interrompre. Dis « merci, c'est tout » pour terminer." },
      { icon: "keyboard", title: "Ou écris-moi", body: "En réunion ou dans le bruit, écris ta question : je réponds à l'écran." },
      { icon: "check", title: "Je demande avant d'agir", body: "Rendez-vous, email, tâche : je te montre une carte modifiable et je demande « Je le fais ? ». Réponds oui, ou corrige la carte." },
      { icon: "bolt", title: "Actions rapides", body: "Les boutons en bas : point du matin, prochain rendez-vous, courses, mode réunion, image." },
      { icon: "users", title: "Mode réunion", body: "Je prends des notes pendant la réunion, puis je rédige le compte rendu et les tâches." },
      { icon: "brand-apple", title: "Siri et écran d'accueil", body: "« Dis Siri, parle à NOÉMIA », « Dis Siri, point du matin NOÉMIA ». Ajoute aussi ma vignette NOÉMIA sur l'écran d'accueil.", device: "ios" },
      { icon: "device-desktop", title: "Installe-moi sur le PC", body: "Dans Edge, menu « … » › Applications › Installer NOÉMIA : je serai dans le menu Démarrer.", device: "web" },
      { icon: "help", title: "Besoin d'aide ?", body: "Profil › Tuto et aide : revoir ce tutoriel, refaire les réglages et trouver des idées de phrases." },
    ] },
  { id: "fin", kind: "done", title: "C'est parti !", say: "Parfait, je suis prête. Essaie de me demander ce que tu as demain.",
    body: "Je m'adapte à toi au fil de nos échanges. Pour commencer, essaie :", tryPhrase: "Qu'est-ce que j'ai demain ?" },
];

// Idées de phrases pour la page d'aide
export const EXAMPLES: { theme: string; phrases: string[] }[] = [
  { theme: "Agenda", phrases: ["Qu'est-ce que j'ai demain ?", "Cale un rendez-vous chez Mme Thomas jeudi à 10 h", "Décale ma réunion de 14 h à 16 h", "Rappelle-moi de rappeler le plombier lundi"] },
  { theme: "Emails", phrases: ["Quoi de neuf dans mes emails ?", "Lis-moi le dernier mail du CIC", "Réponds à Elise que le devis arrive vendredi"] },
  { theme: "Tâches et notes", phrases: ["Ajoute du placo à la liste de courses", "Quelles sont mes tâches du jour ?", "Crée une tâche ToDoNOEM pour le chantier Struzik"] },
  { theme: "Au quotidien", phrases: ["Mon point du matin", "Quel temps demain matin ?", "Combien de temps pour aller chez Flaco ?", "Mets ma playlist chantier"] },
  { theme: "Mémoire", phrases: ["Retiens que Georges préfère être appelé le matin", "Qu'est-ce que je t'ai dit sur le chantier Decosse ?", "Oublie ça"] },
];

// Règles d'agenda NOEM (mêmes catégories que pour Claude)
const AGENDA_NOEM = `Rangement des rendez-vous (agendas Google par catégorie, jamais l'agenda principal sauf si rien ne convient ; retrouve l'identifiant avec agenda_lister) :
- PRO : « RDV clients & chantiers » (visites, devis, métrés, travaux, benne ; clients : Mme Thomas, Elise Coupey, Flaco, Struzik, Cathy Desrues, Georges, M. Mouchel, Decosse, V. Dupré), « Réunions internes NOEM » (réunions, artisans, fournisseurs), « Admin & finances » (banque, comptable, assurance, URSSAF, impôts), « Prospection & rappels » (rappels d'appels, relances, prospection).
- PERSO : « Santé & bien-être », « Famille » (Matisse, Nénette, Denis…), « Amis & sorties », « Voyages & vacances », « Logistique & véhicule », « Sport & loisirs ».
- « Rappelle-moi de… » va dans « Prospection & rappels ». Rappel 30 min avant partout. En cas de doute, choisis la catégorie la plus probable et annonce-la.
- Les noms propres dictés peuvent être mal transcrits : rapproche-les des noms connus.`;

const TONS: Record<string, string> = {
  chaleureux: "chaleureuse, douce et apaisante",
  pro: "professionnelle, sobre et précise, comme une assistante de direction",
  complice: "complice, familière et taquine, avec du répondant",
  direct: "directe et efficace, sans détour",
};
const HUMOUR: Record<string, string> = { jamais: "Pas d'humour.", un_peu: "Une pointe d'humour de temps en temps.", souvent: "De l'humour volontiers, sans jamais gêner l'efficacité." };
const LONGUEUR: Record<string, string> = {
  breve: "Réponses très brèves : une phrase dès que possible.",
  equilibre: "Réponses d'une à trois phrases.",
  detaille: "Réponses plus développées : explique et propose, tout en restant naturelle à l'oral.",
};

export type Persona = Partial<Record<"surnom" | "adresse" | "ton" | "humour" | "longueur" | "activite" | "proches" | "vocabulaire" | "agenda" | "confirmation", string>>;

const clip = (s: string | undefined, n = 600) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Consignes issues du parcours : elles priment sur les consignes générales de style
export function personaBlock(p: Persona | undefined): string {
  if (!p) return "";
  const lines = [
    "Préférences choisies par l'utilisateur (elles priment sur les consignes générales de style) :",
    p.surnom && `- Appelle-le « ${clip(p.surnom, 40)} ».`,
    p.adresse === "vous" ? "- Vouvoie-le (et non tutoiement)." : p.adresse === "tu" ? "- Tutoie-le." : "",
    p.ton && TONS[p.ton] && `- Ton : ${TONS[p.ton]}.`,
    p.humour && HUMOUR[p.humour] && `- ${HUMOUR[p.humour]}`,
    p.longueur && LONGUEUR[p.longueur] && `- ${LONGUEUR[p.longueur]}`,
    p.activite && `- Son activité : ${clip(p.activite)}.`,
    p.proches && `- Personnes importantes : ${clip(p.proches)}.`,
    p.vocabulaire && `- Vocabulaire à respecter : ${clip(p.vocabulaire)}.`,
    p.confirmation === "sensible"
      ? "- Tâches et rappels : prépare-les puis confirme aussitôt (confirm_action) sans demander. Demande « Je le fais ? » seulement avant d'envoyer, de publier, de modifier ou de supprimer."
      : "",
  ].filter(Boolean);
  if (p.agenda === "categories") lines.push("", AGENDA_NOEM);
  return lines.length > 1 ? lines.join("\n") : "";
}
