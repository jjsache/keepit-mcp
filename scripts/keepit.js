// Pont JXA vers Keep It, lancé par server.js via :
//   osascript -l JavaScript scripts/keepit.js '<json>'
// Le JSON contient { action, ...paramètres }. Le texte n'est jamais collé dans le script :
// il arrive en argument, donc aucune injection possible.
// Réponse : { ok: true, r } ou { ok: false, erreur, numero }.

function run(argv) {
  const p = JSON.parse(argv[0]);
  const app = Application("Keep It");
  try {
    const action = ACTIONS[p.action];
    if (!action) throw new Error("Action inconnue : " + p.action);
    return JSON.stringify({ ok: true, r: action(app, p) });
  } catch (e) {
    return JSON.stringify({ ok: false, erreur: String(e.message || e), numero: e.errorNumber || null });
  }
}

// ---------- Outils communs ----------

// Valeur par défaut si l'appel échoue ou si Keep It renvoie « missing value » (null).
function essayer(f, defaut) {
  try {
    const v = f();
    return v == null ? defaut : v;
  } catch (e) {
    return defaut;
  }
}

// Minuscules, sans accents : « Éléphant » et « elephant » se trouvent.
function normaliser(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function uniques(liste) {
  const vus = new Set();
  return liste.filter(t => {
    const k = normaliser(t);
    if (!t || vus.has(k)) return false;
    vus.add(k);
    return true;
  });
}

// Lit en masse les infos de tous les éléments d'une collection (une requête par propriété).
// Ces requêtes ne sont pas atomiques : si Keep It ajoute un élément entre deux (import, synchro iCloud),
// les listes se décalent et les infos d'un élément sont attribuées à un autre. D'où la relecture des ids
// à la fin, et un nouvel essai si la collection a bougé.
// `extras` : autres propriétés à lire dans la même fenêtre, ex. { contenus: c => c.plainTextContent() }.
function lireCollection(coll, extras = {}) {
  for (let essai = 0; essai < 3; essai++) {
    const ids = coll.id();
    const n = ids.length;
    // Une liste de la mauvaise longueur (élément sans dossier, etc.) est relue élément par élément.
    const lire = (enMasse, unParUn) => {
      const v = essayer(enMasse, null);
      if (Array.isArray(v) && v.length === n) return v;
      return ids.map(id => essayer(() => unParUn(coll.byId(id)), null));
    };
    const c = {
      n,
      ids,
      noms: lire(() => coll.name(), it => it.name()),
      types: lire(() => coll.kind(), it => it.kind()),
      tags: lire(() => coll.tagNames(), it => it.tagNames()),
      dossiers: lire(() => coll.folder.name(), it => it.folder().name()),
      modifies: lire(() => coll.modifiedDate(), it => it.modifiedDate()),
      ajoutes: lire(() => coll.addedDate(), it => it.addedDate()),
      supprimes: lire(() => coll.isDeleted(), it => it.isDeleted()),
      favoris: lire(() => coll.isFavorite(), it => it.isFavorite()),
    };
    for (const [cle, f] of Object.entries(extras)) c[cle] = lire(() => f(coll), it => f(it));
    const apres = coll.id();
    if (apres.length === n && apres.every((id, i) => id === ids[i])) return c;
  }
  throw new Error("Keep It modifie sa bibliothèque en ce moment (import ou synchronisation). Réessayez dans quelques secondes.");
}

function resume(c, i) {
  return {
    id: c.ids[i],
    nom: c.noms[i],
    type: c.types[i],
    dossier: c.dossiers[i],
    tags: c.tags[i] || [],
    modifie: c.modifies[i],
    ajoute: c.ajoutes[i],
    favori: !!c.favoris[i],
    supprime: !!c.supprimes[i],
  };
}

function element(app, id) {
  const item = app.keepItItems.byId(id);
  if (essayer(() => item.id(), null) === null) throw new Error("Aucun élément Keep It avec l'id " + id);
  return item;
}

function resumeElement(item) {
  return {
    id: item.id(),
    nom: item.name(),
    type: item.kind(),
    dossier: essayer(() => item.folder().name(), null),
    tags: essayer(() => item.tagNames(), []),
    lien: essayer(() => item.link(), null),
  };
}

// ---------- Actions ----------

const ACTIONS = {
  lister_dossiers(app) {
    const racine = app.topLevelFolder();
    const dossiers = app.folders().map(f => ({
      id: f.id(),
      nom: f.name(),
      parent: essayer(() => f.parentFolder().name(), null),
      nbElements: essayer(() => f.keepItItems.length, null),
      supprime: essayer(() => f.isDeleted(), false),
    }));
    const bundles = app.bundles().map(b => ({
      id: b.id(),
      nom: b.name(),
      parent: essayer(() => b.parentFolder().name(), null),
      nbElements: essayer(() => b.keepItItems.length, null),
    }));
    const etiquettes = app.labels().map(l => ({ id: l.id(), nom: l.name(), nbElements: essayer(() => l.keepItItems.length, null) }));
    // Keep It ne sait pas lister les éléments d'un tag : on compte à partir de tous les éléments.
    const tous = lireCollection(app.keepItItems);
    const compte = {};
    tous.tags.forEach((liste, i) => { if (!tous.supprimes[i]) (liste || []).forEach(t => { compte[t] = (compte[t] || 0) + 1; }); });
    const tags = app.tags.name().map(nom => ({ nom, nbElements: compte[nom] || 0 }));
    const recherchesEnregistrees = app.savedSearches().map(s => ({ id: s.id(), nom: s.name() }));
    return {
      racine: { id: essayer(() => racine.id(), null), nom: essayer(() => racine.name(), null) },
      importParDefaut: essayer(() => app.defaultImportDestination().name(), null),
      dossiers, bundles, etiquettes, tags, recherchesEnregistrees,
    };
  },

  lister_elements(app, p) {
    let coll;
    switch (p.groupe) {
      case "tous": coll = app.keepItItems; break;
      case "recents": coll = app.recentsGroup.keepItItems; break;
      case "favoris": coll = app.favoriteItemsGroup.keepItItems; break;
      case "non_classes": coll = app.unfiledGroup.keepItItems; break;
      case "racine": coll = app.topLevelFolder.keepItItems; break;
      case "supprimes": coll = app.deletedItemsFolder.keepItItems; break;
      case "dossier": coll = app.folders.byId(p.id).keepItItems; break;
      case "bundle": coll = app.bundles.byId(p.id).keepItItems; break;
      case "etiquette": coll = app.labels.byId(p.id).keepItItems; break;
      case "recherche_enregistree": coll = app.savedSearches.byId(p.id).keepItItems; break;
      case "tag": coll = app.keepItItems; break; // filtré plus bas : Keep It ne liste pas les éléments d'un tag
      default: throw new Error("Groupe inconnu : " + p.groupe);
    }
    const c = lireCollection(coll);
    let indices = [...Array(c.n).keys()];
    if (p.groupe === "tag") {
      const cible = normaliser(p.nom);
      indices = indices.filter(i => (c.tags[i] || []).some(t => normaliser(t) === cible));
    }
    if (p.groupe !== "supprimes" && !p.inclure_supprimes) indices = indices.filter(i => !c.supprimes[i]);
    // Les récents gardent l'ordre de Keep It ; les autres, du plus récemment modifié au plus ancien.
    if (p.groupe !== "recents") indices.sort((a, b) => new Date(c.modifies[b] || 0) - new Date(c.modifies[a] || 0));
    const limite = p.limite || 50;
    return { total: indices.length, affiches: Math.min(limite, indices.length), elements: indices.slice(0, limite).map(i => resume(c, i)) };
  },

  rechercher(app, p) {
    const mots = normaliser(p.texte).split(/\s+/).filter(Boolean);
    if (!mots.length) throw new Error("Texte de recherche vide.");
    const champs = new Set(p.dans && p.dans.length ? p.dans : ["nom", "tags", "commentaires", "contenu"]);
    const coll = app.keepItItems;
    const extras = {};
    if (champs.has("commentaires")) extras.commentaires = x => x.comments();
    if (champs.has("contenu")) extras.contenus = x => x.plainTextContent();
    const c = lireCollection(coll, extras);
    const commentaires = c.commentaires || [];
    const contenus = c.contenus || [];
    const resultats = [];
    for (let i = 0; i < c.n; i++) {
      if (c.supprimes[i] && !p.inclure_supprimes) continue;
      const textes = {
        nom: champs.has("nom") ? normaliser(c.noms[i]) : "",
        tags: champs.has("tags") ? normaliser((c.tags[i] || []).join(" ")) : "",
        commentaires: champs.has("commentaires") ? normaliser(commentaires[i]) : "",
        contenu: champs.has("contenu") ? normaliser(contenus[i]) : "",
      };
      const tout = textes.nom + "\n" + textes.tags + "\n" + textes.commentaires + "\n" + textes.contenu;
      if (!mots.every(m => tout.includes(m))) continue;
      const trouveDans = Object.keys(textes).filter(k => mots.some(m => textes[k].includes(m)));
      const score = (trouveDans.includes("nom") ? 8 : 0) + (trouveDans.includes("tags") ? 4 : 0) + (trouveDans.includes("commentaires") ? 2 : 0) + (trouveDans.includes("contenu") ? 1 : 0);
      const r = resume(c, i);
      r.trouveDans = trouveDans;
      if (trouveDans.includes("contenu")) {
        const brut = String(contenus[i]);
        const pos = textes.contenu.indexOf(mots.find(m => textes.contenu.includes(m)));
        const debut = Math.max(0, pos - 80);
        r.extrait = (debut > 0 ? "…" : "") + brut.slice(debut, pos + 160).replace(/\s+/g, " ").trim() + (pos + 160 < brut.length ? "…" : "");
      }
      resultats.push({ r, score, date: new Date(c.modifies[i] || 0) });
    }
    resultats.sort((a, b) => b.score - a.score || b.date - a.date);
    const limite = p.limite || 20;
    return { total: resultats.length, affiches: Math.min(limite, resultats.length), resultats: resultats.slice(0, limite).map(x => x.r) };
  },

  lire_element(app, p) {
    const item = element(app, p.id);
    const chiffre = essayer(() => item.isEncrypted(), false);
    const r = {
      id: item.id(),
      nom: item.name(),
      type: item.kind(),
      dossier: essayer(() => item.folder().name(), null),
      bundles: essayer(() => item.bundles.name(), []),
      etiquette: essayer(() => item.label().name(), null),
      tags: essayer(() => item.tagNames(), []),
      commentaires: essayer(() => item.comments(), null),
      source: essayer(() => item.source(), null),
      lien: essayer(() => item.link(), null),
      ajoute: essayer(() => item.addedDate(), null),
      modifie: essayer(() => item.modifiedDate(), null),
      favori: essayer(() => item.isFavorite(), false),
      supprime: essayer(() => item.isDeleted(), false),
      textModifiable: essayer(() => item.isEditableText(), false),
      chiffre,
    };
    if (chiffre) {
      r.texte = null;
      r.note = "Élément chiffré : contenu non lu.";
      return r;
    }
    const texte = essayer(() => item.plainTextContent(), null);
    const debut = p.debut || 0;
    const max = p.max_caracteres || 20000;
    if (texte) {
      r.longueurTexte = texte.length;
      r.texte = texte.slice(debut, debut + max);
      if (debut + max < texte.length) r.suite = "Texte tronqué : relancer avec debut = " + (debut + max) + " pour lire la suite.";
    } else {
      r.texte = null;
    }
    const aFaire = essayer(() => item.outstandingChecklistItems(), []);
    const faits = essayer(() => item.completedChecklistItems(), []);
    if (aFaire.length || faits.length) r.listeDeControle = { aFaire, faits };
    const surligne = essayer(() => item.highlightedText(), []);
    if (surligne.length) r.surligne = surligne;
    return r;
  },

  // Les notes neuves arrivent par import de fichier RTF (pour garder la mise en forme), qui est asynchrone :
  // on retrouve la note par son nom de fichier et sa date d'ajout. Renvoie null si elle n'est pas encore là.
  trouver_import(app, p) {
    const c = lireCollection(app.keepItItems);
    const depuis = p.depuis - 2000; // les dates de Keep It sont à la seconde près
    let meilleur = -1;
    for (let i = 0; i < c.n; i++) {
      if (c.supprimes[i] || !String(c.noms[i]).startsWith(p.nomFichier)) continue;
      const ajout = new Date(c.ajoutes[i] || 0).getTime();
      if (ajout >= depuis && (meilleur < 0 || ajout > new Date(c.ajoutes[meilleur]).getTime())) meilleur = i;
    }
    if (meilleur < 0) return null;
    return resumeElement(app.keepItItems.byId(c.ids[meilleur]));
  },

  ajouter_a_note(app, p) {
    const item = element(app, p.id);
    if (!item.isEditableText()) throw new Error("« " + item.name() + " » n'est pas un texte modifiable (type : " + item.kind() + ").");
    app.addText(p.texte, { toItem: item });
    const r = resumeElement(item);
    r.longueurTexte = essayer(() => item.plainTextContent().length, null);
    return r;
  },

  etiqueter(app, p) {
    const ajouter = p.ajouter || [];
    const retirer = new Set((p.retirer || []).map(normaliser));
    return p.ids.map(id => {
      const item = element(app, id);
      const avant = item.tagNames();
      const apres = uniques(avant.concat(ajouter)).filter(t => !retirer.has(normaliser(t)));
      item.tagNames = apres;
      return { id, nom: item.name(), tagsAvant: avant, tags: item.tagNames() };
    });
  },
};
