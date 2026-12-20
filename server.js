#!/usr/bin/env node
// Local MCP server for Keep It (Mac): read, search, create and append to notes, add links and tags.
// It drives the app through AppleScript (osascript) and never reads its files on disk.
// No delete tool is exposed.

import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { fileNameFor, markdownToPlainText, markdownToRtf, titleFromText } from "./markdown.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE = path.join(HERE, "scripts", "keepit.js");
const LINK_SCRIPT = path.join(HERE, "scripts", "add-link.applescript");
const IMPORT_SCRIPT = path.join(HERE, "scripts", "import-note.applescript");

// execFile (no shell): text travels as arguments and is never interpreted.
function osascript(args) {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/osascript", args, { timeout: 60_000, maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(errorMessage(stderr || err.message)));
      else resolve(stdout.trim());
    });
  });
}

function errorMessage(raw) {
  if (/-1743/.test(raw)) return "macOS does not allow controlling Keep It. Allow it in System Settings › Privacy & Security › Automation.";
  if (/-1712/.test(raw)) return "Keep It is not responding (timeout). Check that no Keep It window is waiting for an answer.";
  // osascript prefixes its errors with the script path and position: keep only the message.
  return String(raw).replace(/^[\s\S]*?execution error: /, "").trim();
}

async function bridge(action, params = {}) {
  const out = await osascript(["-l", "JavaScript", BRIDGE, JSON.stringify({ action, ...params })]);
  const reply = JSON.parse(out);
  if (!reply.ok) throw new Error(errorMessage(reply.error + (reply.code ? ` (${reply.code})` : "")));
  return reply.r;
}

function respond(fn) {
  return async (args) => {
    try {
      const r = await fn(args);
      return { content: [{ type: "text", text: typeof r === "string" ? r : JSON.stringify(r, null, 2) }] };
    } catch (e) {
      return { content: [{ type: "text", text: "Error: " + e.message }], isError: true };
    }
  };
}

const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const tags = z.array(z.string().min(1)).describe("Tag names; missing tags are created.");
const itemId = z.string().min(1).describe("Keep It item id (from search or list_items).");
const destinationId = z.string().min(1).describe("Id of a folder or bundle (from list_folders). Without an id: Keep It's default import destination.");

const server = new McpServer({ name: "keepit", version: "1.1.0" });

server.registerTool("list_folders", {
  title: "List Keep It folders",
  description: "Keep It's structure: folders, bundles, labels, tags and saved searches, with their ids and item counts.",
  annotations: READ,
}, respond(() => bridge("list_folders")));

server.registerTool("list_items", {
  title: "List the items of a group",
  description: "Items of a Keep It group, from most recently modified to oldest (recent items keep Keep It's order). For folder, bundle, label and saved_search, give the id; for tag, give the name.",
  inputSchema: {
    group: z.enum(["all", "recent", "favorites", "unfiled", "root", "trash", "folder", "bundle", "label", "saved_search", "tag"]),
    id: z.string().optional().describe("Id of the folder, bundle, label or saved search."),
    name: z.string().optional().describe("Tag name (group = tag)."),
    limit: z.number().int().min(1).max(500).optional().describe("Maximum number of items (default 50)."),
    include_deleted: z.boolean().optional().describe("Include items in Keep It's trash (default false)."),
  },
  annotations: READ,
}, respond((a) => {
  if (["folder", "bundle", "label", "saved_search"].includes(a.group) && !a.id) throw new Error(`The "${a.group}" group needs an id.`);
  if (a.group === "tag" && !a.name) throw new Error('The "tag" group needs a name.');
  return bridge("list_items", a);
}));

server.registerTool("search", {
  title: "Search Keep It",
  description: "Search ignoring case and accents. All words must be present. Searches names, tags, comments and full text by default; returns an excerpt when the text matches.",
  inputSchema: {
    text: z.string().min(1).describe("Words to search for."),
    fields: z.array(z.enum(["name", "tags", "comments", "content"])).optional().describe("Limit the search to these fields."),
    limit: z.number().int().min(1).max(100).optional().describe("Maximum number of results (default 20)."),
    include_deleted: z.boolean().optional().describe("Also search Keep It's trash."),
  },
  annotations: READ,
}, respond((a) => bridge("search", a)));

server.registerTool("read_item", {
  title: "Read a Keep It item",
  description: "Metadata and plain text of an item (note, text, PDF, link…), with checklists and highlights when there are any. Long text is returned in chunks: use offset to read the rest.",
  inputSchema: {
    id: itemId,
    offset: z.number().int().min(0).optional().describe("Start position in the text (default 0)."),
    max_chars: z.number().int().min(1).max(100_000).optional().describe("Maximum number of characters returned (default 20,000)."),
  },
  annotations: READ,
}, respond((a) => bridge("read_item", a)));

server.registerTool("create_note", {
  title: "Create a Keep It note",
  description: "Creates a new formatted Keep It note, in a folder or bundle if an id is given. The text can be written in Markdown (# headings, **bold**, *italic*, lists, - [ ] checkboxes, links): it is turned into real formatting, with no Markdown syntax left visible. Creation takes one to a few seconds.",
  inputSchema: {
    text: z.string().min(1).describe("Content of the note, in Markdown or plain text."),
    name: z.string().optional().describe('Title; otherwise the first line of the text. Keep It replaces "/" and ":" with "-".'),
    folder_id: destinationId.optional(),
    tags: tags.optional(),
  },
  annotations: WRITE,
}, respond(async (a) => {
  const name = a.name?.trim() || titleFromText(a.text);
  const fileName = fileNameFor(name);
  const dir = await mkdtemp(path.join(os.tmpdir(), "keepit-mcp-"));
  const since = Date.now();
  try {
    const rtf = await markdownToRtf(a.text, dir, fileName);
    const ok = await osascript([IMPORT_SCRIPT, rtf, a.folder_id || "", ...(a.tags || [])]);
    if (ok !== "true") throw new Error("Keep It did not accept the note import.");
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
  // The import is asynchronous: wait for the note to appear (20 s at most).
  for (let attempt = 0; attempt < 40; attempt++) {
    await new Promise((r) => setTimeout(r, 500));
    const note = await bridge("find_import", { fileName, since }).catch(() => null);
    if (note) {
      await rm(dir, { recursive: true, force: true });
      return note;
    }
  }
  // Temporary file kept: Keep It may still be copying it.
  return `Import started, but the note "${name}" is not visible in Keep It yet. Check again in a few seconds with search.`;
}));

server.registerTool("append_to_note", {
  title: "Append text to a note",
  description: "Appends text to the end of an existing note or editable text file. Keep It only accepts plain text here: any Markdown is turned into plain text (• bullets, ☐ ☑ checkboxes, \"text (address)\" links), with no Markdown syntax left visible.",
  inputSchema: {
    id: itemId,
    text: z.string().min(1).describe("Text to append, in Markdown or plain text."),
  },
  annotations: WRITE,
}, respond(async (a) => bridge("append_to_note", { id: a.id, text: await markdownToPlainText(a.text) })));

server.registerTool("add_link", {
  title: "Save a web link",
  description: "Saves a web address in Keep It. The import is asynchronous: the item appears a few seconds later.",
  inputSchema: {
    url: z.string().regex(/^https?:\/\/\S+$/i, "An http or https address is expected.").describe("Address of the page."),
    name: z.string().optional().describe("Item name; otherwise the page title or the address."),
    folder_id: destinationId.optional(),
    tags: tags.optional(),
    offline: z.boolean().optional().describe("true: also save a copy of the page (default false)."),
  },
  annotations: { ...WRITE, openWorldHint: true },
}, respond(async (a) => {
  const ok = await osascript([LINK_SCRIPT, a.url, a.name || "", a.folder_id || "", String(!!a.offline), ...(a.tags || [])]);
  if (ok !== "true") throw new Error("Keep It did not accept the link.");
  return "Link sent to Keep It. The item will appear in a few seconds.";
}));

server.registerTool("tag_items", {
  title: "Add or remove tags",
  description: "Adds and/or removes tags on one or more items. Missing tags are created.",
  inputSchema: {
    ids: z.array(itemId).min(1),
    add: tags.optional(),
    remove: z.array(z.string().min(1)).optional().describe("Tags to remove (ignoring case and accents)."),
  },
  annotations: { ...WRITE, idempotentHint: true },
}, respond((a) => {
  if (!a.add?.length && !a.remove?.length) throw new Error("Nothing to do: give add or remove.");
  return bridge("tag_items", a);
}));

await server.connect(new StdioServerTransport());
