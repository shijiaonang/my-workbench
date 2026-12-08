' My Workbench - silent launcher (no console window)
' Double-click to start. For troubleshooting use the .cmd launcher instead.
'
' Hard rules for this file (both learned the hard way, 2026-11-04):
'   1) PURE ASCII ONLY - including comments. Windows Script Host reads .vbs as
'      ANSI (GBK on zh-CN); UTF-8 Chinese bytes, even inside a comment, decode
'      into stray quote characters and break the parser.
'   2) Do NOT hardcode the shell folder name - it is named in Chinese. We find
'      it by searching for the Electron executable instead.
'   3) Avoid VBScript reserved words as variable names (sub, dim, property...).
Option Explicit

Dim fso, sh, root, shellDir, cmd, child

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")

root = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = root

shellDir = ""
For Each child In fso.GetFolder(root).SubFolders
  If fso.FileExists(child.Path & "\node_modules\electron\dist\electron.exe") Then
    shellDir = child.Path
    Exit For
  End If
Next

If shellDir = "" Then
  MsgBox "Electron not found in any subfolder of:" & vbCrLf & root & vbCrLf & vbCrLf & _
         "Open the shell folder and run:  npm install", vbExclamation, "My Workbench"
  WScript.Quit 1
End If

cmd = "node """ & shellDir & "\node_modules\electron\cli.js"" """ & shellDir & """"

sh.Run cmd, 0, False