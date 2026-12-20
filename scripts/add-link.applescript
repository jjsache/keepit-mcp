-- Adds a web link to Keep It. Run by server.js as:
--   osascript scripts/add-link.applescript <url> <name> <folder or bundle id> <offline true|false> [tags…]
-- Name and id may be empty. Written in AppleScript (not JXA) because only AppleScript
-- can pass a list of tags to "add link".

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
				error "No folder or bundle with id " & groupId
			end if
			if theName is "" then
				return add link theURL save for offline offline to theGroup with tags theTags
			else
				return add link theURL with name theName save for offline offline to theGroup with tags theTags
			end if
		end if
	end tell
end run
