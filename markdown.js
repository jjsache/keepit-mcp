// Converts the text Claude writes (often Markdown) for Keep It, so no Markdown syntax (#, **, - [ ])
// ever shows up in a note:
// - new note: Markdown → HTML → RTF (textutil), then imported by Keep It as a real formatted note;
// - appending to a note: Keep It only accepts plain text there, so Markdown → plain text (• bullets, ☐ ☑ boxes).

import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Marked } from "marked";

const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Keep It's note font: Helvetica Neue 12 pt. Sizes in px: textutil keeps them as points.
const CSS = 'body{font-family:"Helvetica Neue";font-size:12px;color:#000} h1{font-size:20px} h2{font-size:16px} h3,h4,h5,h6{font-size:14px} a{color:#0000e9} code,pre{font-family:Menlo;font-size:11px}';

function converter({ plainText }) {
  return new Marked({
    gfm: true,
    breaks: true,
    renderer: {
      // Raw HTML is shown as text; images become links (otherwise textutil would fetch them from the internet).
      html({ text }) {
        return escapeHtml(text);
      },
      image({ href, text }) {
        return plainText ? escapeHtml(`${text || "image"} (${href})`) : `<a href="${escapeHtml(href)}">${escapeHtml(text || href)}</a>`;
      },
      link({ href, tokens }) {
        if (!plainText) return false; // default rendering: a clickable link
        const text = this.parser.parseInline(tokens);
        return text === escapeHtml(href) ? text : `${text} (${escapeHtml(href)})`;
      },
      checkbox({ checked }) {
        return checked ? "☑ " : "☐ ";
      },
      // Task lists (and every list in plain text): bullets written out as characters,
      // otherwise we would get "• ☐ task", and plain text would lose its bullets.
      list(token) {
        if (!plainText && !token.items.some((item) => item.task)) return false;
        const start = Number(token.start) || 1;
        return token.items
          .map((item, i) => {
            const bullet = item.task ? "" : token.ordered ? `${start + i}. ` : "• ";
            const content = this.parser.parse(item.tokens).trim().replace(/^<p>/, "").replace(/<\/p>$/, "");
            return `<div>${bullet}${content}</div>\n`;
          })
          .join("");
      },
    },
  });
}

const toRich = converter({ plainText: false });
const toPlain = converter({ plainText: true });

function page(body, style = "") {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${style}</style></head><body>${body}</body></html>`;
}

function textutil(args, input) {
  return new Promise((resolve, reject) => {
    const p = spawn("/usr/bin/textutil", args);
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error("textutil: " + (err.trim() || "exit code " + code)))));
    p.stdin.end(input);
  });
}

// Writes `<dir>/<fileName>.rtf` and returns its path.
export async function markdownToRtf(markdown, dir, fileName) {
  const html = path.join(dir, "note.html");
  const rtf = path.join(dir, fileName + ".rtf");
  await writeFile(html, page(toRich.parse(markdown), CSS), "utf8");
  await textutil(["-format", "html", "-convert", "rtf", "-output", rtf, html], "");
  return rtf;
}

export async function markdownToPlainText(markdown) {
  const text = await textutil(["-stdin", "-format", "html", "-convert", "txt", "-stdout"], page(toPlain.parse(markdown)));
  // textutil turns <br> into Unicode line/paragraph separators: put real line breaks back.
  return text.replace(/[\p{Zl}\p{Zp}]/gu, "\n").replace(/\s+$/, "");
}

// Title of a note with no name: first non-empty line, stripped of Markdown syntax.
export function titleFromText(markdown) {
  const line = String(markdown).split("\n").map((l) => l.trim()).find(Boolean) || "Note";
  const title = line
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|_|`|~~)/g, "")
    .trim();
  return (title || "Note").slice(0, 80);
}

// Keep It names a note after its file, and its names are file names: "/" and ":" are rejected
// (a rename containing them is silently ignored). So they are replaced with "-".
export function fileNameFor(name) {
  return name.replace(/[/:]/g, "-").replace(/^\.+/, "").trim().slice(0, 120) || "Note";
}
