' origin: lead/deepseek-v4.1-flash | 2026-11-26T23:00:00+08:00 | launch the dshnotify handler with no console window
'
' Why this file exists: registering the protocol command as `powershell.exe -File ...`
' makes Windows create a console for every toast-button click, so the user sees a black
' window flash. wscript.exe is a GUI host: it never allocates a console, and it starts
' PowerShell with window style 0 (hidden). The URL arrives as pure data and is only ever
' forwarded as one quoted argument -- never parsed or executed here.
'
Option Explicit

Dim url, psPath, cmd
If WScript.Arguments.Count < 1 Then WScript.Quit 0
url = WScript.Arguments(0)
If Len(url) = 0 Then WScript.Quit 0

' The handler lives next to this script; derive the directory from our own path.
psPath = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\")) & "notify-action-handler.ps1"

' Reject ASCII control characters (0..31 and 127) before building command line.
Dim i, chCode
For i = 1 To Len(url)
  chCode = AscW(Mid(url, i, 1))
  If chCode >= 0 And chCode < 32 Or chCode = 127 Then WScript.Quit 0
Next

' Quotes are stripped so the value can never break out of the argument we build.
url = Replace(url, """", "")

' Double trailing backslashes so a trailing "\" cannot escape the closing quote.
Dim bsCount
bsCount = 0
Do While Len(url) - bsCount > 0 And Mid(url, Len(url) - bsCount, 1) = "\"
  bsCount = bsCount + 1
Loop
If bsCount > 0 Then url = url & String(bsCount, "\")

' Absolute powershell.exe path (deadcorner P3-11): bare names resolve via cwd/PATH,
' which a writable activation cwd could use to plant a fake executable.
Dim shell, sysRoot, psExe
Set shell = CreateObject("WScript.Shell")
sysRoot = shell.ExpandEnvironmentStrings("%SystemRoot%")
If Len(sysRoot) = 0 Then sysRoot = "C:\Windows"
psExe = sysRoot & "\System32\WindowsPowerShell\v1.0\powershell.exe"

cmd = """" & psExe & """ -NoProfile -NonInteractive -ExecutionPolicy Bypass -File """ _
    & psPath & """ """ & url & """"

CreateObject("WScript.Shell").Run cmd, 0, False
WScript.Quit 0
