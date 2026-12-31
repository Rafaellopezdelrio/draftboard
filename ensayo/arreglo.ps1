# The two faults seen on a real PC with the published 0.7.0, only in a throw-away Windows. Uses the rehearsal's own tools.
#   A: 0.6.27 -> candidate.   B: 0.6.27 -> published 0.7.0 (both faults have to show) -> candidate (both have to be gone).
param([string]$Pack = 'C:\PACK', [string]$Iconos)
$t = Get-Content "$Pack\ensayo-windows.ps1" -Raw -Encoding UTF8; $cut = $t.IndexOf("'### 3. Sin tener nada'"); if ($cut -lt 0) { throw 'no encaja' }
[IO.File]::WriteAllText("$Pack\herramientas.ps1", $t.Substring(0, $cut)); . "$Pack\herramientas.ps1" -Pack $Pack
$ErrorActionPreference = 'Stop'; $pub = "$Pack\publicada\Draftboard_0.7.0_x64-setup.exe"; $mine = $Sitio.EscritorioPropio; $all = $Sitio.EscritorioComun
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Drawing; using System.Drawing.Imaging; using System.IO; using System.Runtime.InteropServices;
public static class Look {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Info { public IntPtr h; public int i; public uint a; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string d; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)] public string t; }
  [StructLayout(LayoutKind.Sequential)] struct Id { public uint cb; public IntPtr h; public uint id; public Guid g; }
  [StructLayout(LayoutKind.Sequential)] struct Box { public int l, t, r, b; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SHGetFileInfo(string p, uint a, ref Info s, uint c, uint f);
  [DllImport("shell32.dll")] static extern int Shell_NotifyIconGetRect(ref Id id, out Box r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr after, string c, string t);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
  // A tray icon is 16 pixels in the middle of its place. "DEV %|pixels of the cream of our mark|picture": without cream, it is not our icon.
  static string Small(Bitmap b) { int mint = 0, cream = 0, n = 0, l = b.Width / 2 - 8, t = b.Height / 2 - 8; for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++) { Color c = b.GetPixel(l + x, t + y); if (c.R > 215 && c.G > 185 && c.G < 240 && c.B > 130 && c.B < 215 && c.R - c.B > 35) cream++; if (x < 4 || x > 12 || y < 4 || y > 12) continue; n++; if (c.R < 170 && c.G > 190 && c.B > 170) mint++; } var m = new MemoryStream(); b.Save(m, ImageFormat.Png); return (mint * 100 / n) + "|" + cream + "|" + Convert.ToBase64String(m.ToArray()); }
  static string Judge(Bitmap b) { int mint = 0, n = 0; for (int y = b.Height / 5; y < b.Height * 4 / 5; y++) for (int x = b.Width / 5; x < b.Width * 4 / 5; x++) { Color c = b.GetPixel(x, y); n++; if (c.R < 170 && c.G > 190 && c.B > 170) mint++; } var m = new MemoryStream(); b.Save(m, ImageFormat.Png); return (mint * 100 / n) + "|" + Convert.ToBase64String(m.ToArray()); }
  // What Windows shows for a file: the program's own icon, without the arrow of the shortcuts.
  public static string File(string p) { var s = new Info(); SHGetFileInfo(p, 0, ref s, (uint)Marshal.SizeOf(s), 0x100); using (var i = Icon.FromHandle(s.h)) using (var b = i.ToBitmap()) return Judge(b); }
  // What is on the screen where the tray icon of that process is. Empty when Windows does not say where.
  public static string Tray(int pid, bool click) {
    for (IntPtr h = IntPtr.Zero; (h = FindWindowEx(IntPtr.Zero, h, "tray_icon_app", null)) != IntPtr.Zero;) { uint o; GetWindowThreadProcessId(h, out o); if (o != pid) continue;
      for (uint k = 0; k < 30; k++) { var id = new Id { h = h, id = k }; id.cb = (uint)Marshal.SizeOf(id); Box r; if (Shell_NotifyIconGetRect(ref id, out r) != 0 || r.r <= r.l) continue; if (click) { SetCursorPos((r.l + r.r) / 2, (r.t + r.b) / 2); mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero); return ""; } using (var b = new Bitmap(r.r - r.l, r.b - r.t)) { using (var g = Graphics.FromImage(b)) g.CopyFromScreen(r.l, r.t, 0, 0, b.Size); return Small(b); } } }
    return "";
  }
}
"@
function Check([bool]$Ok, [string]$What) { if ($Ok) { "PASA  $What" } else { Fail $What } }
function Save-Link([string]$File, [string]$To) { $l = (New-Object -ComObject WScript.Shell).CreateShortcut($File); $l.TargetPath = $To; $l.Save() }
function Target([string]$File) { (New-Object -ComObject WScript.Shell).CreateShortcut($File).TargetPath }
# Like the real PC: the only icon is on the player's own desktop and a 64-bit program saved it. The one for everyone belongs to another program.
function Like-The-Real-PC {
  if (![Environment]::Is64BitProcess) { throw 'hace falta PowerShell de 64 bits' }
  Remove-Item "$mine\*.lnk", "$all\*.lnk" -Force; Save-Link "$mine\Draftboard.lnk" (App-Path); Save-Link "$all\Draftboard.lnk" "$env:WINDIR\System32\notepad.exe"
  $seen = & "$env:WINDIR\SysWOW64\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "(New-Object -ComObject WScript.Shell).CreateShortcut('$mine\Draftboard.lnk').TargetPath"
  Check ($seen -like '*Program Files (x86)*') "el acceso es como el del PC real: a 32 bits se lee $seen"
}
function Names([string]$Dir) { @(Get-ChildItem $Dir -Filter *.lnk | Sort-Object Name | ForEach-Object BaseName) -join ', ' }
function Program-Icon { node "$Pack\bandeja.cjs" (App-Path) "$Iconos\icon.ico" "$Iconos\dev\icon.ico"; $script:icono = $LASTEXITCODE }
# Opened as any player does. Windows hides new icons behind the arrow: this one is asked to stay in sight, and if not, the arrow is opened.
function Tray-Icon {
  Start-Process (App-Path); Start-Sleep 8; $hidden = 'HKCU:\Control Panel\NotifyIconSettings'
  foreach ($k in Get-ChildItem $hidden -ErrorAction SilentlyContinue) { if ("$((Get-ItemProperty $k.PSPath).ExecutablePath)" -like "*$Exe") { Set-ItemProperty $k.PSPath IsPromoted 1 -Type DWord } }
  Get-Process explorer -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 6; if (!(Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer }; Start-Sleep 6
  $x = Get-Process $process -ErrorAction SilentlyContinue | Select-Object -First 1; $r = ''
  if ($x) { $r = [Look]::Tray($x.Id, $false); if ($r -and $r.Split('|')[1] -eq '0') { [void][Look]::Tray($x.Id, $true); Start-Sleep 3; $r = [Look]::Tray($x.Id, $false) } }
  Close-App; $r
}
# Seeing something else, or nothing, is a failed check and never a pass.
function Check-Tray([string]$Case, [bool]$Dev) {
  $dev, $ours, $picture = (Tray-Icon).Split('|'); "  IMAGEN reloj $Case $picture"
  if ([int]$ours -lt 5) { Fail "$Case no se ve nuestro icono junto al reloj ($ours puntos de la marca)"; return }
  Check (([int]$dev -gt 0) -eq $Dev) "$Case icono junto al reloj: cartel DEV $dev %, $ours puntos de nuestra marca"
}
function Fixed([string]$Case) {
  $n = Names $mine; Check ($n -eq 'Five Shift') "$Case acceso del escritorio: $n"; Check ((Target "$mine\Five Shift.lnk") -eq (App-Path)) "$Case y abre la app"
  Check ((Names $all) -eq 'Draftboard' -and (Target "$all\Draftboard.lnk") -like '*notepad.exe') "$Case el acceso de otro programa sigue igual"
  Program-Icon; Check ($script:icono -eq 0) "$Case el programa lleva el icono de produccion"
  $i = [Look]::File("$mine\Five Shift.lnk"); Check ($i.StartsWith('0|')) "$Case icono que ensena Windows en el acceso, cartel DEV $($i.Split('|')[0]) %"; "  IMAGEN acceso $Case $($i.Split('|')[1])"
  Check-Tray $Case $false
}
'### A. De la 0.6.27 publica a la corregida'
Setup $old '/S', '/AllUsers'; Pack 'prepara' '-Que', 'datos'; Use-App '0.6.27'; $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; if (!(Test-Path $run)) { New-Item $run | Out-Null }; Set-ItemProperty $run 'Draftboard' "`"$(App-Path)`" --minimized"
Like-The-Real-PC; Photo 'caso4-antes'; Update-Reopening; Fixed 'A'; Use-App '0.7.0' 'datos'; Photo 'caso4-despues'; Compare-Case '4'; Wipe
'### B. Quien ya tiene la 0.7.0 publicada'
Setup $old '/S', '/AllUsers'; Like-The-Real-PC; Setup $pub $update; Start-Sleep 5; Close-App
$n = Names $mine; Check ($n -eq 'Draftboard') "B la 0.7.0 publicada deja el fallo del acceso: $n"; $said = Program-Icon; Check ($script:icono -ne 0) "B y el del icono DEV ($("$said" -replace '^FALLA ', ''))"
Check-Tray 'B publicada' $true
Setup $new $update; Start-Sleep 5; Close-App; Fixed 'B'
'### Desinstalar'
Setup "$(Split-Path (App-Path))\uninstall.exe" '/S'; Start-Sleep 8; Check ((Names $mine) -eq '') "al desinstalar se va nuestro acceso: [$(Names $mine)]"; Check ((Names $all) -eq 'Draftboard') 'y se queda el de otro programa'
Remove-Item "$all\Draftboard.lnk"; Wipe
"FALLOS: $script:fallos"; exit $script:fallos