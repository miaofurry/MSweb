' MSweb-Lite - silent launcher.
'
' Double-click this file to start the panel in the background and open it in
' your browser, without a console window. Use start.bat instead if you want to
' watch the logs live.
'
' To stop everything, run stop.bat or use the tray icon.
'
' Keep this file CRLF + pure ASCII.

Option Explicit
Dim shell, fso, here, nodeExe, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

here = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = here

If fso.FileExists(here & "\runtime\node.exe") Then
  nodeExe = """" & here & "\runtime\node.exe"""
Else
  nodeExe = "node"
End If

cmd = """" & nodeExe & """ """ & here & "\app\main.mjs"" --no-tray"
shell.Run cmd, 0, False
