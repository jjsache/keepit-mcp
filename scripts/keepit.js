// JXA bridge to Keep It, run by server.js as:
//   osascript -l JavaScript scripts/keepit.js '<json>'
// The JSON holds { action, ...parameters }. Text is never pasted into the script:
// it arrives as an argument, so no injection is possible.
// Reply: { ok: true, r } or { ok: false, error, code }.

function run(argv) {
  const p = JSON.parse(argv[0]);
  const app = Application("Keep It");
  try {
    const action = ACTIONS[p.action];
    if (!action) throw new Error("Unknown action: " + p.action);
    return JSON.stringify({ ok: true, r: action(app, p) });
  } catch (e) {
    return JSON.stringify({ ok: false, error: String(e.message || e), code: e.errorNumber || null });
  }
}

// ---------- Helpers ----------

// Fallback value when the call fails or Keep It returns "missing value" (null).
function attempt(f, fallback) {
  try {
    const v = f();
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

// Lowercase, accents removed: "Éléphant" and "elephant" match.
function normalize(s) {
  return String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function unique(list) {
  const seen = new Set();
  return list.filter(t => {
    const k = normalize(t);
    if (!t || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// Bulk-reads the properties of every item in a collection (one request per property).
// These requests are not atomic: if Keep It adds an item between two of them (import, iCloud sync),
// the lists shift and one item's data ends up attached to another. Hence the ids are re-read
// at the end, and the read is retried if the collection changed.
// `extras`: other properties to read in the same window, e.g. { contents: c => c.plainTextContent() }.
function readCollection(coll, extras = {}) {
  for (let attemptNo = 0; attemptNo < 3; attemptNo++) {
    const ids = coll.id();
    const n = ids.length;
    // A list of the wrong length (item without a folder, etc.) is re-read item by item.
    const read = (bulk, single) => {
      const v = attempt(bulk, null);
      if (Array.isArray(v) && v.length === n) return v;
      return ids.map(id => attempt(() => single(coll.byId(id)), null));
    };
    const c = {
      n,
      ids,
      names: read(() => coll.name(), it => it.name()),
      kinds: read(() => coll.kind(), it => it.kind()),
      tags: read(() => coll.tagNames(), it => it.tagNames()),
      folders: read(() => coll.folder.name(), it => it.folder().name()),
      modified: read(() => coll.modifiedDate(), it => it.modifiedDate()),
      added: read(() => coll.addedDate(), it => it.addedDate()),
      deleted: read(() => coll.isDeleted(), it => it.isDeleted()),
      favorites: read(() => coll.isFavorite(), it => it.isFavorite()),
    };
    for (const [key, f] of Object.entries(extras)) c[key] = read(() => f(coll), it => f(it));
    const after = coll.id();
    if (after.length === n && after.every((id, i) => id === ids[i])) return c;
  }
  throw new Error("Keep It is changing its library right now (import or sync). Try again in a few seconds.");
}

function summary(c, i) {
  return {
    id: c.ids[i],
    name: c.names[i],
    kind: c.kinds[i],
    folder: c.folders[i],
    tags: c.tags[i] || [],
    modified: c.modified[i],
    added: c.added[i],
    favorite: !!c.favorites[i],
    deleted: !!c.deleted[i],
  };
}

function getItem(app, id) {
  const item = app.keepItItems.byId(id);
  if (attempt(() => item.id(), null) === null) throw new Error("No Keep It item with id " + id);
  return item;
}

function itemSummary(item) {
  return {
    id: item.id(),
    name: item.name(),
    kind: item.kind(),
    folder: attempt(() => item.folder().name(), null),
    tags: attempt(() => item.tagNames(), []),
    link: attempt(() => item.link(), null),
  };
}

// ---------- Actions ----------

const ACTIONS = {
  list_folders(app) {
    const root = app.topLevelFolder();
    const folders = app.folders().map(f => ({
      id: f.id(),
      name: f.name(),
      parent: attempt(() => f.parentFolder().name(), null),
      itemCount: attempt(() => f.keepItItems.length, null),
      deleted: attempt(() => f.isDeleted(), false),
    }));
    const bundles = app.bundles().map(b => ({
      id: b.id(),
      name: b.name(),
      parent: attempt(() => b.parentFolder().name(), null),
      itemCount: attempt(() => b.keepItItems.length, null),
    }));
    const labels = app.labels().map(l => ({ id: l.id(), name: l.name(), itemCount: attempt(() => l.keepItItems.length, null) }));
    // Keep It cannot list the items of a tag: count them from all items.
    const all = readCollection(app.keepItItems);
    const count = {};
    all.tags.forEach((list, i) => { if (!all.deleted[i]) (list || []).forEach(t => { count[t] = (count[t] || 0) + 1; }); });
    const tags = app.tags.name().map(name => ({ name, itemCount: count[name] || 0 }));
    const savedSearches = app.savedSearches().map(s => ({ id: s.id(), name: s.name() }));
    return {
      root: { id: attempt(() => root.id(), null), name: attempt(() => root.name(), null) },
      defaultImportDestination: attempt(() => app.defaultImportDestination().name(), null),
      folders, bundles, labels, tags, savedSearches,
    };
  },

  list_items(app, p) {
    let coll;
    switch (p.group) {
      case "all": coll = app.keepItItems; break;
      case "recent": coll = app.recentsGroup.keepItItems; break;
      case "favorites": coll = app.favoriteItemsGroup.keepItItems; break;
      case "unfiled": coll = app.unfiledGroup.keepItItems; break;
      case "root": coll = app.topLevelFolder.keepItItems; break;
      case "trash": coll = app.deletedItemsFolder.keepItItems; break;
      case "folder": coll = app.folders.byId(p.id).keepItItems; break;
      case "bundle": coll = app.bundles.byId(p.id).keepItItems; break;
      case "label": coll = app.labels.byId(p.id).keepItItems; break;
      case "saved_search": coll = app.savedSearches.byId(p.id).keepItItems; break;
      case "tag": coll = app.keepItItems; break; // filtered below: Keep It cannot list a tag's items
      default: throw new Error("Unknown group: " + p.group);
    }
    const c = readCollection(coll);
    let indices = [...Array(c.n).keys()];
    if (p.group === "tag") {
      const target = normalize(p.name);
      indices = indices.filter(i => (c.tags[i] || []).some(t => normalize(t) === target));
    }
    if (p.group !== "trash" && !p.include_deleted) indices = indices.filter(i => !c.deleted[i]);
    // Recent items keep Keep It's order; the others go from most recently modified to oldest.
    if (p.group !== "recent") indices.sort((a, b) => new Date(c.modified[b] || 0) - new Date(c.modified[a] || 0));
    const limit = p.limit || 50;
    return { total: indices.length, shown: Math.min(limit, indices.length), items: indices.slice(0, limit).map(i => summary(c, i)) };
  },

  search(app, p) {
    const words = normalize(p.text).split(/\s+/).filter(Boolean);
    if (!words.length) throw new Error("Empty search text.");
    const fields = new Set(p.fields && p.fields.length ? p.fields : ["name", "tags", "comments", "content"]);
    const coll = app.keepItItems;
    const extras = {};
    if (fields.has("comments")) extras.comments = x => x.comments();
    if (fields.has("content")) extras.contents = x => x.plainTextContent();
    const c = readCollection(coll, extras);
    const comments = c.comments || [];
    const contents = c.contents || [];
    const results = [];
    for (let i = 0; i < c.n; i++) {
      if (c.deleted[i] && !p.include_deleted) continue;
      const texts = {
        name: fields.has("name") ? normalize(c.names[i]) : "",
        tags: fields.has("tags") ? normalize((c.tags[i] || []).join(" ")) : "",
        comments: fields.has("comments") ? normalize(comments[i]) : "",
        content: fields.has("content") ? normalize(contents[i]) : "",
      };
      const everything = texts.name + "\n" + texts.tags + "\n" + texts.comments + "\n" + texts.content;
      if (!words.every(w => everything.includes(w))) continue;
      const matchedIn = Object.keys(texts).filter(k => words.some(w => texts[k].includes(w)));
      const score = (matchedIn.includes("name") ? 8 : 0) + (matchedIn.includes("tags") ? 4 : 0) + (matchedIn.includes("comments") ? 2 : 0) + (matchedIn.includes("content") ? 1 : 0);
      const r = summary(c, i);
      r.matchedIn = matchedIn;
      if (matchedIn.includes("content")) {
        const raw = String(contents[i]);
        const pos = texts.content.indexOf(words.find(w => texts.content.includes(w)));
        const start = Math.max(0, pos - 80);
        r.excerpt = (start > 0 ? "…" : "") + raw.slice(start, pos + 160).replace(/\s+/g, " ").trim() + (pos + 160 < raw.length ? "…" : "");
      }
      results.push({ r, score, date: new Date(c.modified[i] || 0) });
    }
    results.sort((a, b) => b.score - a.score || b.date - a.date);
    const limit = p.limit || 20;
    return { total: results.length, shown: Math.min(limit, results.length), results: results.slice(0, limit).map(x => x.r) };
  },

  read_item(app, p) {
    const item = getItem(app, p.id);
    const encrypted = attempt(() => item.isEncrypted(), false);
    const r = {
      id: item.id(),
      name: item.name(),
      kind: item.kind(),
      folder: attempt(() => item.folder().name(), null),
      bundles: attempt(() => item.bundles.name(), []),
      label: attempt(() => item.label().name(), null),
      tags: attempt(() => item.tagNames(), []),
      comments: attempt(() => item.comments(), null),
      source: attempt(() => item.source(), null),
      link: attempt(() => item.link(), null),
      added: attempt(() => item.addedDate(), null),
      modified: attempt(() => item.modifiedDate(), null),
      favorite: attempt(() => item.isFavorite(), false),
      deleted: attempt(() => item.isDeleted(), false),
      editableText: attempt(() => item.isEditableText(), false),
      encrypted,
    };
    if (encrypted) {
      r.text = null;
      r.note = "Encrypted item: content not read.";
      return r;
    }
    const text = attempt(() => item.plainTextContent(), null);
    const offset = p.offset || 0;
    const max = p.max_chars || 20000;
    if (text) {
      r.textLength = text.length;
      r.text = text.slice(offset, offset + max);
      if (offset + max < text.length) r.more = "Text truncated: call again with offset = " + (offset + max) + " to read the rest.";
    } else {
      r.text = null;
    }
    const outstanding = attempt(() => item.outstandingChecklistItems(), []);
    const completed = attempt(() => item.completedChecklistItems(), []);
    if (outstanding.length || completed.length) r.checklist = { outstanding, completed };
    const highlights = attempt(() => item.highlightedText(), []);
    if (highlights.length) r.highlights = highlights;
    return r;
  },

  // New notes arrive as an imported RTF file (to keep the formatting), which is asynchronous:
  // the note is found by its file name and date added. Returns null if it is not there yet.
  find_import(app, p) {
    const c = readCollection(app.keepItItems);
    const since = p.since - 2000; // Keep It's dates are rounded to the second
    let best = -1;
    for (let i = 0; i < c.n; i++) {
      if (c.deleted[i] || !String(c.names[i]).startsWith(p.fileName)) continue;
      const added = new Date(c.added[i] || 0).getTime();
      if (added >= since && (best < 0 || added > new Date(c.added[best]).getTime())) best = i;
    }
    if (best < 0) return null;
    return itemSummary(app.keepItItems.byId(c.ids[best]));
  },

  append_to_note(app, p) {
    const item = getItem(app, p.id);
    if (!item.isEditableText()) throw new Error("\"" + item.name() + "\" is not editable text (kind: " + item.kind() + ").");
    app.addText(p.text, { toItem: item });
    const r = itemSummary(item);
    r.textLength = attempt(() => item.plainTextContent().length, null);
    return r;
  },

  tag_items(app, p) {
    const add = p.add || [];
    const remove = new Set((p.remove || []).map(normalize));
    return p.ids.map(id => {
      const item = getItem(app, id);
      const before = item.tagNames();
      const after = unique(before.concat(add)).filter(t => !remove.has(normalize(t)));
      item.tagNames = after;
      return { id, name: item.name(), tagsBefore: before, tags: item.tagNames() };
    });
  },
};
