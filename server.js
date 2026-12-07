#!/usr/bin/env node
// Serveur MCP local pour Keep It (Mac) : lire, rechercher, créer et compléter des notes, ajouter des liens et des tags.
// Il pilote l'app par AppleScript (osascript), sans jamais lire ses fichiers sur le disque.
// Aucune suppression n'est exposée.

import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { markdownVersRtf, markdownVersTexte, nomDeFichier, titreDepuisTexte } from "./markdown.js";

const ICI = path.dirname(fileURLToPath(import.meta.url));
const PONT = path.join(ICI, "scripts", "keepit.js");
const SCRIPT_LIEN = path.join(ICI, "scripts", "ajouter-lien.applescript");
const SCRIPT_IMPORT = path.join(ICI, "scripts", "importer-note.applescript");

// execFile (sans shell) : les textes passent en arguments, jamais interprétés.
function osascript(args) {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/osascript", args, { timeout: 60_000, maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(messageErreur(stderr || err.message)));
      else resolve(stdout.trim());
    });
  });
}

function messageErreur(brut) {
  if (/-1743/.test(brut)) return "macOS refuse que Claude contrôle Keep It. Autorisez-le dans Réglages Système › Confidentialité et sécurité › Automatisation.";
  if (/-1712/.test(brut)) return "Keep It ne répond pas (délai dépassé). Vérifiez qu'aucune fenêtre n'attend une réponse dans Keep It.";
  return String(brut).trim();
}

async function pont(action, params = {}) {
  const sortie = await osascript(["-l", "JavaScript", PONT, JSON.stringify({ action, ...params })]);
  const rep = JSON.parse(sortie);
  if (!rep.ok) throw new Error(messageErreur(rep.erreur + (rep.numero ? ` (${rep.numero})` : "")));
  return rep.r;
}

function reponse(fn) {
  return async (args) => {
    try {
      const r = await fn(args);
      return { content: [{ type: "text", text: typeof r === "string" ? r : JSON.stringify(r, null, 2) }] };
    } catch (e) {
      return { content: [{ type: "text", text: "Erreur : " + e.message }], isError: true };
    }
  };
}

const LECTURE = { readOnlyHint: true, openWorldHint: false };
const ECRITURE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const tags = z.array(z.string().min(1)).describe("Noms de tags ; les tags manquants sont créés.");
const idElement = z.string().min(1).describe("Id de l'élément Keep It (donné par rechercher ou lister_elements).");
const idDestination = z.string().min(1).describe("Id d'un dossier ou d'un bundle (donné par lister_dossiers). Sans id : destination d'import par défaut de Keep It.");

const server = new McpServer({ name: "keepit", version: "1.0.0" });

server.registerTool("lister_dossiers", {
  title: "Lister les dossiers Keep It",
  description: "Arborescence de Keep It : dossiers, bundles, étiquettes, tags et recherches enregistrées, avec leurs ids et le nombre d'éléments.",
  annotations: LECTURE,
}, reponse(() => pont("lister_dossiers")));

server.registerTool("lister_elements", {
  title: "Lister les éléments d'un groupe",
  description: "Éléments d'un groupe Keep It, du plus récemment modifié au plus ancien (les récents gardent l'ordre de Keep It). Pour dossier, bundle, etiquette et recherche_enregistree, donner l'id ; pour tag, donner le nom.",
  inputSchema: {
    groupe: z.enum(["tous", "recents", "favoris", "non_classes", "racine", "supprimes", "dossier", "bundle", "etiquette", "recherche_enregistree", "tag"]),
    id: z.string().optional().describe("Id du dossier, bundle, étiquette ou recherche enregistrée."),
    nom: z.string().optional().describe("Nom du tag (groupe = tag)."),
    limite: z.number().int().min(1).max(500).optional().describe("Nombre maximum d'éléments (50 par défaut)."),
    inclure_supprimes: z.boolean().optional().describe("Inclure les éléments à la corbeille de Keep It (non par défaut)."),
  },
  annotations: LECTURE,
}, reponse((a) => {
  if (["dossier", "bundle", "etiquette", "recherche_enregistree"].includes(a.groupe) && !a.id) throw new Error(`Le groupe « ${a.groupe} » demande un id.`);
  if (a.groupe === "tag" && !a.nom) throw new Error("Le groupe « tag » demande un nom.");
  return pont("lister_elements", a);
}));

server.registerTool("rechercher", {
  title: "Rechercher dans Keep It",
  description: "Recherche sans tenir compte des majuscules ni des accents. Tous les mots doivent être présents. Cherche par défaut dans le nom, les tags, les commentaires et le texte complet ; renvoie un extrait quand le texte correspond.",
  inputSchema: {
    texte: z.string().min(1).describe("Mots à chercher."),
    dans: z.array(z.enum(["nom", "tags", "commentaires", "contenu"])).optional().describe("Limiter la recherche à ces champs."),
    limite: z.number().int().min(1).max(100).optional().describe("Nombre maximum de résultats (20 par défaut)."),
    inclure_supprimes: z.boolean().optional().describe("Chercher aussi dans la corbeille de Keep It."),
  },
  annotations: LECTURE,
}, reponse((a) => pont("rechercher", a)));

server.registerTool("lire_element", {
  title: "Lire un élément Keep It",
  description: "Métadonnées et texte brut d'un élément (note, texte, PDF, lien…), avec listes de contrôle et passages surlignés s'il y en a. Les longs textes sont découpés : utiliser debut pour lire la suite.",
  inputSchema: {
    id: idElement,
    debut: z.number().int().min(0).optional().describe("Position de départ dans le texte (0 par défaut)."),
    max_caracteres: z.number().int().min(1).max(100_000).optional().describe("Nombre maximum de caractères renvoyés (20 000 par défaut)."),
  },
  annotations: LECTURE,
}, reponse((a) => pont("lire_element", a)));

server.registerTool("creer_note", {
  title: "Créer une note Keep It",
  description: "Crée une nouvelle note Keep It mise en forme, dans un dossier ou un bundle si un id est donné. Le texte peut être écrit en Markdown (titres #, **gras**, *italique*, listes, cases - [ ], liens) : il est converti en vraie mise en forme, sans aucun signe Markdown visible. La création prend une à quelques secondes.",
  inputSchema: {
    texte: z.string().min(1).describe("Contenu de la note, en Markdown ou en texte simple."),
    nom: z.string().optional().describe("Titre ; sinon la première ligne du texte. Keep It remplace / et : par -."),
    dossier_id: idDestination.optional(),
    tags: tags.optional(),
  },
  annotations: ECRITURE,
}, reponse(async (a) => {
  const nom = a.nom?.trim() || titreDepuisTexte(a.texte);
  const nomFichier = nomDeFichier(nom);
  const dossier = await mkdtemp(path.join(os.tmpdir(), "keepit-mcp-"));
  const depuis = Date.now();
  try {
    const rtf = await markdownVersRtf(a.texte, dossier, nomFichier);
    const ok = await osascript([SCRIPT_IMPORT, rtf, a.dossier_id || "", ...(a.tags || [])]);
    if (ok !== "true") throw new Error("Keep It n'a pas accepté l'import de la note.");
  } catch (e) {
    await rm(dossier, { recursive: true, force: true });
    throw e;
  }
  // L'import est asynchrone : on attend que la note apparaisse (20 s au plus).
  for (let essai = 0; essai < 40; essai++) {
    await new Promise((r) => setTimeout(r, 500));
    const note = await pont("trouver_import", { nomFichier, depuis }).catch(() => null);
    if (note) {
      await rm(dossier, { recursive: true, force: true });
      return note;
    }
  }
  // Fichier temporaire gardé : Keep It est peut-être encore en train de le copier.
  return `Import lancé, mais la note « ${nom} » n'est pas encore visible dans Keep It. Vérifier dans quelques secondes avec rechercher.`;
}));

server.registerTool("ajouter_a_note", {
  title: "Ajouter du texte à une note",
  description: "Ajoute du texte à la fin d'une note ou d'un fichier texte modifiable existant. Keep It n'accepte ici que du texte brut : le Markdown éventuel est converti en texte simple (puces •, cases ☐ ☑, liens « texte (adresse) »), sans signe Markdown visible.",
  inputSchema: {
    id: idElement,
    texte: z.string().min(1).describe("Texte à ajouter à la fin, en Markdown ou en texte simple."),
  },
  annotations: ECRITURE,
}, reponse(async (a) => pont("ajouter_a_note", { id: a.id, texte: await markdownVersTexte(a.texte) })));

server.registerTool("ajouter_lien", {
  title: "Enregistrer un lien web",
  description: "Enregistre une adresse web dans Keep It. L'import est asynchrone : l'élément apparaît quelques secondes plus tard.",
  inputSchema: {
    url: z.string().regex(/^https?:\/\/\S+$/i, "Adresse http ou https attendue.").describe("Adresse de la page."),
    nom: z.string().optional().describe("Nom de l'élément ; sinon le titre de la page ou l'adresse."),
    dossier_id: idDestination.optional(),
    tags: tags.optional(),
    hors_ligne: z.boolean().optional().describe("true : enregistrer aussi une copie de la page (non par défaut)."),
  },
  annotations: { ...ECRITURE, openWorldHint: true },
}, reponse(async (a) => {
  const ok = await osascript([SCRIPT_LIEN, a.url, a.nom || "", a.dossier_id || "", String(!!a.hors_ligne), ...(a.tags || [])]);
  if (ok !== "true") throw new Error("Keep It n'a pas accepté le lien.");
  return "Lien envoyé à Keep It. L'élément apparaîtra dans quelques secondes.";
}));

server.registerTool("etiqueter", {
  title: "Ajouter ou retirer des tags",
  description: "Ajoute et/ou retire des tags sur un ou plusieurs éléments. Les tags manquants sont créés.",
  inputSchema: {
    ids: z.array(idElement).min(1),
    ajouter: tags.optional(),
    retirer: z.array(z.string().min(1)).optional().describe("Tags à retirer (sans tenir compte des majuscules ni des accents)."),
  },
  annotations: { ...ECRITURE, idempotentHint: true },
}, reponse((a) => {
  if (!a.ajouter?.length && !a.retirer?.length) throw new Error("Rien à faire : donner ajouter ou retirer.");
  return pont("etiqueter", a);
}));

await server.connect(new StdioServerTransport());
