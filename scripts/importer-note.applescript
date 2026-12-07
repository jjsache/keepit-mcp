-- Importe un fichier RTF dans Keep It en le convertissant en note. Lancé par server.js via :
--   osascript scripts/importer-note.applescript <chemin du .rtf> <id dossier ou bundle> [tags…]
-- L'id peut être vide (destination d'import par défaut). L'import est asynchrone :
-- server.js retrouve ensuite la note par son nom et sa date d'ajout.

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
				error "Aucun dossier ni bundle avec l'id " & groupId
			end if
			return add files {theFile} by copying converting text files true always keep both true to theGroup with tags theTags
		end if
	end tell
end run
