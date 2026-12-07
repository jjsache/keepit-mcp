// Conversion du texte écrit par Claude (souvent du Markdown) pour Keep It.
// JJ ne veut jamais voir de syntaxe Markdown (#, **, - [ ]) dans ses notes :
// - note neuve : Markdown → HTML → RTF (textutil), importé ensuite par Keep It comme une vraie note mise en forme ;
// - ajout à une note : Keep It n'accepte que du texte brut, donc Markdown → texte simple (puces •, cases ☐ ☑).

import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Marked } from "marked";

const echapper = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Police des notes Keep It : Helvetica Neue 12 pt. Tailles en px : textutil les reprend telles quelles en points.
const CSS = 'body{font-family:"Helvetica Neue";font-size:12px;color:#000} h1{font-size:20px} h2{font-size:16px} h3,h4,h5,h6{font-size:14px} a{color:#0000e9} code,pre{font-family:Menlo;font-size:11px}';

function convertisseur({ pourTexteBrut }) {
  return new Marked({
    gfm: true,
    breaks: true,
    renderer: {
      // HTML brut affiché tel quel ; images remplacées par un lien (textutil irait sinon les chercher sur internet).
      html({ text }) {
        return echapper(text);
      },
      image({ href, text }) {
        return pourTexteBrut ? echapper(`${text || "image"} (${href})`) : `<a href="${echapper(href)}">${echapper(text || href)}</a>`;
      },
      link({ href, tokens }) {
        if (!pourTexteBrut) return false; // rendu par défaut : lien cliquable
        const texte = this.parser.parseInline(tokens);
        return texte === echapper(href) ? texte : `${texte} (${echapper(href)})`;
      },
      checkbox({ checked }) {
        return checked ? "☑ " : "☐ ";
      },
      // Listes de tâches (et toutes les listes en texte brut) : puces écrites en toutes lettres,
      // sinon on aurait « • ☐ tâche », et le texte brut perdrait ses puces.
      list(token) {
        if (!pourTexteBrut && !token.items.some((item) => item.task)) return false;
        const debut = Number(token.start) || 1;
        return token.items
          .map((item, i) => {
            const puce = item.task ? "" : token.ordered ? `${debut + i}. ` : "• ";
            const contenu = this.parser.parse(item.tokens).trim().replace(/^<p>/, "").replace(/<\/p>$/, "");
            return `<div>${puce}${contenu}</div>\n`;
          })
          .join("");
      },
    },
  });
}

const versRiche = convertisseur({ pourTexteBrut: false });
const versBrut = convertisseur({ pourTexteBrut: true });

function page(corps, style = "") {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${style}</style></head><body>${corps}</body></html>`;
}

function textutil(args, entree) {
  return new Promise((resolve, reject) => {
    const p = spawn("/usr/bin/textutil", args);
    let sortie = "";
    let erreur = "";
    p.stdout.on("data", (d) => (sortie += d));
    p.stderr.on("data", (d) => (erreur += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(sortie) : reject(new Error("textutil : " + (erreur.trim() || "code " + code)))));
    p.stdin.end(entree);
  });
}

// Écrit `<dossier>/<nomFichier>.rtf` et renvoie son chemin.
export async function markdownVersRtf(markdown, dossier, nomFichier) {
  const html = path.join(dossier, "note.html");
  const rtf = path.join(dossier, nomFichier + ".rtf");
  await writeFile(html, page(versRiche.parse(markdown), CSS), "utf8");
  await textutil(["-format", "html", "-convert", "rtf", "-output", rtf, html], "");
  return rtf;
}

export async function markdownVersTexte(markdown) {
  const texte = await textutil(["-stdin", "-format", "html", "-convert", "txt", "-stdout"], page(versBrut.parse(markdown)));
  // textutil rend les <br> en séparateurs Unicode (U+2028, U+2029) : on remet de vrais retours à la ligne.
  return texte.replace(/[\u2028\u2029]/g, "\n").replace(/\s+$/, "");
}

// Titre d'une note sans nom : première ligne non vide, débarrassée des signes Markdown.
export function titreDepuisTexte(markdown) {
  const ligne = String(markdown).split("\n").map((l) => l.trim()).find(Boolean) || "Note";
  const titre = ligne
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|`|~~)/g, "")
    .trim();
  return (titre || "Note").slice(0, 80);
}

// Keep It nomme la note d'après le fichier, et ses noms sont des noms de fichiers : / et : y sont refusés
// (un renommage qui les contient est ignoré sans erreur). On les remplace donc par « - ».
export function nomDeFichier(nom) {
  return nom.replace(/[/:]/g, "-").replace(/^\.+/, "").trim().slice(0, 120) || "Note";
}
