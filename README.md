# Keep It MCP

English · [Français](README.fr.md)

A local MCP server that lets Claude (or any MCP client) read and write in **Keep It**, the notes app for Mac.
The server drives the app through AppleScript. It never reads Keep It's files on disk and **never deletes anything**: there is no delete tool.

> Independent project, not affiliated with the maker of Keep It. "Keep It" is a trademark of its owner.

## Tools
| Tool | What it does |
|---|---|
| `list_folders` | list folders, bundles, labels, tags (with item counts) and saved searches |
| `list_items` | list the items of a group: all, recent, favorites, unfiled, root, trash, folder, bundle, label, tag… |
| `search` | search names, tags, comments and full text, ignoring case and accents |
| `read_item` | read an item's text and metadata (long text is returned in chunks) |
| `create_note` | create a **formatted** note (headings, bold, italic, lists, ☐ ☑ checkboxes, links) in a folder or bundle, with tags |
| `append_to_note` | append text to the end of an existing note (plain text only: that is all Keep It accepts there) |
| `add_link` | save a web page (optional offline copy) |
| `tag_items` | add or remove tags |

Claude often writes Markdown. That Markdown never shows up raw in Keep It:
- new note: Markdown → HTML (`marked`) → RTF (`textutil`, built into macOS), then Keep It imports the RTF
  as a real note, in Helvetica Neue 12 pt like its own notes;
- appending to a note: Markdown → plain text, with • bullets, ☐ ☑ checkboxes and "text (address)" links.

## Requirements
- macOS with the **Keep It** app installed and opened at least once.
- **Node.js 20** or later.

## Installation
```bash
git clone https://github.com/jjsache/keepit-mcp.git
cd keepit-mcp
npm install
```

In **Claude Code** (replace the path with your clone's path):
```bash
claude mcp add keepit -s user -- node /path/to/keepit-mcp/server.js
```

In **Claude Desktop**, add to `claude_desktop_config.json`:
```json
{
  "mcpServers": {
    "keepit": {
      "command": "node",
      "args": ["/path/to/keepit-mcp/server.js"]
    }
  }
}
```

## macOS permission
On first use, macOS asks permission to control Keep It. Only **Automation › Keep It** is needed.
You can review or revoke it in System Settings › Privacy & Security › Automation.

## Files
- `server.js`: the MCP server (tools and parameter checks).
- `scripts/keepit.js`: the commands sent to Keep It (JavaScript for Automation).
- `markdown.js`: Markdown conversion (formatted note or plain text).
- `scripts/import-note.applescript`: imports the RTF as a note, with folder and tags.
- `scripts/add-link.applescript`: adds a link, in AppleScript, the only language that can pass tags to that command.

## Keep It quirks discovered along the way
- The "with tags" parameter rejects lists sent from JavaScript, so tags are written directly to the
  item's `tag names` property.
- Keep It cannot list the items of a tag: filtering is done over all items.
- Bulk reads are not atomic. If an import lands during a read, the lists shift: the server re-reads
  the ids to detect it, then retries.
- File import is asynchronous: the server waits for the note (20 s at most), finding it by name and
  date added.
- Keep It names are file names: "/" and ":" are rejected (the rename is silently ignored). They become
  "-" in the name; the title inside the note keeps them.
- `textutil` turns line breaks into Unicode line separators (U+2028) in plain text: they are turned
  back into real line breaks.

## License
MIT, see [LICENSE](LICENSE).

---

Made by [Newpress](https://applications.newpress.fr/en/), which also makes Mac apps: [PDF-Paddock](https://applications.newpress.fr/pdf-paddock/en/), [VistaDock](https://applications.newpress.fr/en/vistadock/) and [BrainBroom](https://applications.newpress.fr/en/brainbroom/).
