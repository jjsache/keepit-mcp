-- Ajoute un lien web à Keep It. Lancé par server.js via :
--   osascript scripts/ajouter-lien.applescript <url> <nom> <id dossier ou bundle> <hors ligne true|false> [tags…]
-- Le nom et l'id peuvent être vides. En AppleScript (et non JXA) car seul AppleScript
-- sait passer une liste de tags à « add link ».

on run argv
	set theURL to item 1 of argv
	set theName to item 2 of argv
	set groupId to item 3 of argv
	set offline to ((item 4 of argv) is "true")
	if (count of argv) > 4 then
		set theTags to items 5 thru -1 of argv
	else
		set theTags to {}
	end if
	tell application "Keep It"
		if groupId is "" then
			if theName is "" then
				return add link theURL save for offline offline with tags theTags
			else
				return add link theURL with name theName save for offline offline with tags theTags
			end if
		else
			if exists folder id groupId then
				set theGroup to folder id groupId
			else if exists bundle id groupId then
				set theGroup to bundle id groupId
			else
				error "Aucun dossier ni bundle avec l'id " & groupId
			end if
			if theName is "" then
				return add link theURL save for offline offline to theGroup with tags theTags
			else
				return add link theURL with name theName save for offline offline to theGroup with tags theTags
			end if
		end if
	end tell
end run
