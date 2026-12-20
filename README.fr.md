# MCP Keep It

[English](README.md) · Français

Serveur MCP local qui permet à Claude (ou à tout client MCP) de lire et d'écrire dans **Keep It**, l'app de notes pour Mac.
Le serveur pilote l'app par AppleScript ; il ne lit jamais les fichiers de Keep It sur le disque et **ne supprime rien** : aucun outil de suppression n'existe.

> Projet indépendant, sans lien avec l'éditeur de Keep It. « Keep It » est une marque de son propriétaire.

## Outils
Les noms des outils sont en anglais, comme leurs paramètres et leurs résultats.

| Outil | Rôle |
|---|---|
| `list_folders` | dossiers, bundles, étiquettes, tags (avec nombre d'éléments), recherches enregistrées |
| `list_items` | éléments d'un groupe : tous, récents, favoris, non classés, racine, corbeille, dossier, bundle, étiquette, tag… |
| `search` | dans le nom, les tags, les commentaires et le texte complet ; sans tenir compte des majuscules ni des accents |
| `read_item` | texte et métadonnées d'un élément (texte long découpé en morceaux) |
| `create_note` | nouvelle note **mise en forme** (titres, gras, italique, listes, cases ☐ ☑, liens), dans un dossier ou un bundle, avec tags |
| `append_to_note` | ajouter du texte à la fin d'une note existante (texte simple : Keep It n'accepte que ça ici) |
| `add_link` | enregistrer une page web (copie hors ligne en option) |
| `tag_items` | ajouter ou retirer des tags |

Claude écrit souvent en Markdown. Ce Markdown n'apparaît jamais tel quel dans Keep It :
- note neuve : Markdown → HTML (`marked`) → RTF (`textutil`, outil du Mac), puis import du RTF par Keep It,
  qui en fait une vraie note, en Helvetica Neue 12 pt comme ses propres notes ;
- ajout à une note : Markdown → texte simple, avec puces •, cases ☐ ☑ et liens « texte (adresse) ».

## Prérequis
- macOS avec l'app **Keep It** installée et ouverte au moins une fois.
- **Node.js 20** ou plus récent.

## Installation
```bash
git clone https://github.com/jjsache/keepit-mcp.git
cd keepit-mcp
npm install
```

Dans **Claude Code** (remplacer le chemin par celui du dossier cloné) :
```bash
claude mcp add keepit -s user -- node /chemin/vers/keepit-mcp/server.js
```

Dans **Claude Desktop**, ajouter dans `claude_desktop_config.json` :
```json
{
  "mcpServers": {
    "keepit": {
      "command": "node",
      "args": ["/chemin/vers/keepit-mcp/server.js"]
    }
  }
}
```

## Autorisation macOS
Au premier appel, macOS demande d'autoriser le pilotage de Keep It. Seule l'autorisation
**Automatisation › Keep It** est nécessaire. Elle se voit et se retire dans
Réglages Système › Confidentialité et sécurité › Automatisation.

## Fichiers
- `server.js` : le serveur MCP (outils et vérification des paramètres).
- `scripts/keepit.js` : les commandes envoyées à Keep It (JavaScript pour macOS).
- `markdown.js` : conversion du Markdown (note mise en forme ou texte simple).
- `scripts/import-note.applescript` : import du RTF comme note, avec dossier et tags.
- `scripts/add-link.applescript` : ajout de lien, en AppleScript, seul langage capable de passer des tags à cette commande.

## Particularités de Keep It découvertes
- Le paramètre « with tags » refuse les listes envoyées depuis JavaScript : les tags sont écrits
  directement dans la propriété `tag names` de l'élément.
- Keep It ne sait pas lister les éléments d'un tag : le filtre se fait sur tous les éléments.
- Les lectures en masse ne sont pas atomiques. Si un import arrive pendant une lecture, les listes se
  décalent : le serveur relit les ids pour le détecter, puis recommence.
- L'import d'un fichier est asynchrone : le serveur attend la note (20 s au plus) en la cherchant par
  nom et date d'ajout.
- Les noms Keep It sont des noms de fichiers : « / » et « : » y sont refusés (renommage ignoré sans
  erreur). Ils deviennent « - » dans le nom ; le titre dans le texte de la note les garde.
- `textutil` transforme les retours à la ligne en séparateurs Unicode (U+2028) dans le texte simple :
  ils sont remis en vrais retours à la ligne.

## Licence
MIT, voir [LICENSE](LICENSE).

---

Réalisé par [Newpress](https://applications.newpress.fr/), qui fait aussi des applications Mac : [PDF-Paddock](https://applications.newpress.fr/pdf-paddock/fr/), [VistaDock](https://applications.newpress.fr/vistadock/) et [BrainBroom](https://applications.newpress.fr/brainbroom/).
