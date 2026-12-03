-- Herdr Notify: posts the jayson-toast mod's macOS notifications, so that clicking one
-- opens Herdr (a notification from plain `osascript` opens Script Editor instead).
-- Launched by the mod with a request in .notify-request (title, subtitle, body: one per line):
-- it posts it and quits. Clicking the notification launches it again with no request:
-- it brings Herdr to the front and runs the toast's action (.notify-action) via notify-click.sh.
on run
	set base to (POSIX path of (path to home folder)) & ".config/herdr-app/mods/jayson-toast/"
	set req to base & ".notify-request"
	if (do shell script "test -f " & quoted form of req & " && echo 1 || echo 0") is "1" then
		set txt to read (POSIX file req) as «class utf8»
		do shell script "rm -f " & quoted form of req
		set ps to paragraphs of txt
		set t to "Herdr"
		set s to ""
		set b to ""
		if (count of ps) > 0 then set t to item 1 of ps
		if (count of ps) > 1 then set s to item 2 of ps
		if (count of ps) > 2 then set b to item 3 of ps
		display notification b with title t subtitle s
		delay 1
	else
		tell application id "dev.herdr.app" to activate
		do shell script "/bin/sh " & quoted form of (base & "notify-click.sh") & " >/dev/null 2>&1 &"
	end if
end run
