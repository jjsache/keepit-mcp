-- Imports an RTF file into Keep It, converting it to a note. Run by server.js as:
--   osascript scripts/import-note.applescript <path to the .rtf> <folder or bundle id> [tags…]
-- The id may be empty (Keep It's default import destination). The import is asynchronous:
-- server.js then finds the note by its name and date added.

on run argv
	set theFile to POSIX file (item 1 of argv)
	set groupId to item 2 of argv
	if (count of argv) > 2 then
		set theTags to items 3 thru -1 of argv
	else
		set theTags to {}
	end if
	tell application "Keep It"
		if groupId is "" then
			return add files {theFile} by copying converting text files true always keep both true with tags theTags
		else
			if exists folder id groupId then
				set theGroup to folder id groupId
			else if exists bundle id groupId then
				set theGroup to bundle id groupId
			else
				error "No folder or bundle with id " & groupId
			end if
			return add files {theFile} by copying converting text files true always keep both true to theGroup with tags theTags
		end if
	end tell
end run
