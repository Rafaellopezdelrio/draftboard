# Runs ONLY in a throw-away Windows (GitHub test machine or a VM), never on Rafa's PC: comun.ps1 of the pack stops it there.
# The real public 0.6.27 installers, then the real candidate over them, with invented data. Usage: ensayo-windows.ps1 -Pack C:\PACK
# Needs node, and QA_PLAYWRIGHT = folder of the playwright package.
param([string]$Pack = 'C:\PACK')
. "$Pack\comun.ps1"
$ErrorActionPreference = 'Stop'; $I = "$Pack\instaladores"; $old = "$I\Draftboard_0.6.27_x64-setup.exe"; $new = "$I\Draftboard_0.7.0_x64-setup.exe"; $msi = "$I\Draftboard_0.6.27_x64_es-ES.msi"
$process = [IO.Path]::GetFileNameWithoutExtension($Exe); $update = '/P', '/UPDATE', '/R', '/ARGS'; $script:fallos = 0; $script:hechos = @()
function Fail([string]$Why) { $script:fallos++; "FALLA $Why" }
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Dialogs {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, Each f, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, StringBuilder l, uint flags, uint ms, out IntPtr r);
  // GetWindowText cannot read the texts inside another program's window: they have to be asked for.
  static string Get(IntPtr h, bool cls) { var s = new StringBuilder(600); IntPtr r; if (cls) GetClassName(h, s, 600); else if (SendMessageTimeout(h, 0xD, (IntPtr)600, s, 2, 1000, out r) == IntPtr.Zero) GetWindowText(h, s, 600); return s.ToString(); }
  static bool Has(IntPtr h, string cls) { bool f = false; EnumChildWindows(h, (c, l) => { if (Get(c, true) == cls) f = true; return true; }, IntPtr.Zero); return f; }
  static string Texts(IntPtr h) { var t = Get(h, false); EnumChildWindows(h, (c, l) => { if (Get(c, true) == "Static") t += " " + Get(c, false); return true; }, IntPtr.Zero); return t.Replace("\r", " ").Replace("\n", " "); }
  // Answers the questions on screen. The MSI's "remove it?" gets yes or no; a notice with only OK is closed. Returns what they said.
  public static string[] Answer(int setup, bool yes, bool closeMain) {
    var said = new List<string>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || Get(h, true) != "#32770") return true;
      uint pid; GetWindowThreadProcessId(h, out pid); string who; try { who = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName.ToLower(); } catch { return true; }
      // Windows Installer numbers its Yes and No 3001 and 3002, not 6 and 7 like any other message box.
      IntPtr yesButton = GetDlgItem(h, 3001), noButton = GetDlgItem(h, 3002); bool ask = IsWindowVisible(yesButton) && IsWindowVisible(noButton);
      if (who == "msiexec" && ask) { said.Add("MSI pregunta: " + Texts(h)); PostMessage(h, 0x111, (IntPtr)(yes ? 3001 : 3002), yes ? yesButton : noButton); }
      // A silent 0.6.27 never kept a language, so the update asks for it: accept the one it offers.
      else if (pid == setup && GetWindow(h, 4) == IntPtr.Zero && Get(h, false) == "Installer Language" && Has(h, "ComboBox")) { said.Add("Idioma: " + Texts(h)); PostMessage(h, 0x111, (IntPtr)1, IntPtr.Zero); }
      else if (pid == setup && GetWindow(h, 4) != IntPtr.Zero) { said.Add("Aviso: " + Texts(h)); PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero); }
      else if (pid == setup && closeMain) PostMessage(h, 0x10, IntPtr.Zero, IntPtr.Zero);
      return true; }, IntPtr.Zero);
    return said.ToArray();
  }
}
'@
function Pack([string]$File, [string[]]$More) { powershell -NoProfile -ExecutionPolicy Bypass -File "$Pack\$File.ps1" @More; if ($LASTEXITCODE) { $script:fallos++ } }
function Photo([string]$Name) { Close-App; Pack 'foto' '-Nombre', $Name }
function Compare-Case([string]$Case) { $script:hechos += $Case; Pack 'compara' '-Caso', $Case }
# Runs an installer answering its questions. -No: say no when the MSI asks to be removed; then it must NOT end well.
function Setup([string]$File, [string[]]$With, [switch]$No) {
  if ($File -eq $new) { Approved }
  $p = Start-Process $File -ArgumentList $With -PassThru; $null = $p.Handle; $t = Get-Date; $noticed = $null; $script:avisos = @()
  while (!$p.HasExited) {
    if (((Get-Date) - $t).TotalSeconds -gt 180) { $p.Kill(); Fail "$File no termina"; return }
    $said = [Dialogs]::Answer($p.Id, !$No, [bool]($No -and $noticed -and ((Get-Date) - $noticed).TotalSeconds -gt 5))
    foreach ($s in $said) { if ($script:avisos -notcontains $s) { $script:avisos += $s; "  $s" }; if ($s -like 'Aviso*') { $noticed = Get-Date } }; Start-Sleep -Milliseconds 400
  }
  "$(Split-Path $File -Leaf) $With -> $($p.ExitCode)"; if ([bool]$p.ExitCode -ne [bool]$No) { Fail "codigo $($p.ExitCode)" }
}
function Close-App { Get-Process $process -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2 }
function App-Path { $d = @($Sitio.Programas | Where-Object { Test-Path "$_\$Exe" }); if ($d.Count -ne 1) { throw "programas instalados: $($d.Count)" }; "$($d[0])\$Exe" }
# Opens it like a user and needs the home screen of that version, not only a live process.
function Use-App([string]$Version, [string]$What = 'mira') { node "$Pack\usa.cjs" (App-Path) $What $Version; if ($LASTEXITCODE) { $script:fallos++ } }
function Update-Reopening { Setup $new $update; Check-Reopened }
function Check-Reopened { # /R: the app comes back by itself, from its folder and already updated
  $x = $null; for ($i = 0; $i -lt 40 -and !$x; $i++) { Start-Sleep 1; $x = Get-Process $process -ErrorAction SilentlyContinue | Select-Object -First 1 }
  if (!$x) { Fail 'la app no se vuelve a abrir sola' } elseif ($x.Path -ne (App-Path) -or (Get-Item $x.Path).VersionInfo.ProductVersion -ne '0.7.0') { Fail "se abre otra cosa: $($x.Path)" } else { "PASA  se vuelve a abrir sola: $($x.Path)" }
  # Nobody else has opened it yet: the copy and the v15 can only be its own work.
  $b = "$($Sitio.Datos)\backups"; for ($i = 0; $i -lt 60 -and !(Get-ChildItem $b -Filter 'pre-v15-from-v12-*.json' -ErrorAction SilentlyContinue); $i++) { Start-Sleep 1 }
  node "$Pack\usa.cjs" - abierta 0.7.0; if ($LASTEXITCODE) { Fail 'la app que se abre sola no se puede usar' }; Start-Sleep 5
  if ($x -and $x.HasExited) { Fail 'la app que se abre sola se cierra' }; Photo 'reabierta'; $f = (Get-Content "$Pack\fotos\reabierta.json" -Raw -Encoding UTF8 | ConvertFrom-Json).base
  if ($f.version -ne 15 -or $f.integridad -ne 'ok') { Fail "la app que se abre sola no actualiza los datos: v$($f.version) $($f.integridad)" } else { 'PASA  la app que se abre sola actualiza los datos ella misma' }
}
function Wipe { Close-App; foreach ($d in $Sitio.Programas) { if (Test-Path "$d\uninstall.exe") { Setup "$d\uninstall.exe" '/S'; Start-Sleep 8 } }; foreach ($d in $Sitio.Datos, $Sitio.DatosLocales) { if (Test-Path $d) { Remove-Item $d -Recurse -Force } } }

# To look into the app, also the one the installer opens by itself. This Windows runs as administrator, and there WebView2 150 and later
# only takes these from the whole computer's policy: https://github.com/MicrosoftEdge/WebView2Feedback/issues/5640
$env:QA_PUERTO = '9333'; $peek = 'HKLM:\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'; New-Item $peek -Force | Out-Null; Set-ItemProperty $peek $Exe (node "$Pack\usa.cjs" - argumentos)
# A test machine may lack the desktop and Start menu folders every Windows has.
foreach ($d in 'EscritorioPropio', 'EscritorioComun', 'InicioPropio', 'InicioComun') { New-Item -ItemType Directory -Force $Sitio[$d] | Out-Null }
# The invented key and names must not reach Riot or our server.
Add-Content "$env:WINDIR\System32\drivers\etc\hosts" (@('europe', 'americas', 'asia', 'sea', 'euw1', 'na1' | ForEach-Object { "127.0.0.1 $_.api.riotgames.com" }) + '127.0.0.1 draftboard-riot-proxy.rafael-lopez-serrano-99.workers.dev')
if (Test-Path "$Pack\firmado.json") { '=== ENSAYO DEFINITIVO: el instalador firmado ===' } else { '=== ENSAYO PRELIMINAR: instalador sin firma. No vale para publicar ===' }
Pack 'prepara' '-Que', 'instaladores'; foreach ($f in $old, $new, $msi) { if (!(Test-Path $f)) { throw "falta $f" } }
# Definitive: the fingerprint comes from the job that fetched the draft, not from any file here. Checked before every use.
function Approved { if ($env:APROBADA -and (Get-FileHash $new).Hash -ne $env:APROBADA) { throw 'el instalador no es el aprobado' } }
if ((Test-Path "$Pack\firmado.json") -ne [bool]$env:APROBADA) { throw 'falta la huella aprobada, o sobra' }; Approved
'### 3. Sin tener nada'
Photo 'caso3-antes'; Setup $new '/S', '/AllUsers'; Use-App '0.7.0' 'limpia'; Photo 'caso3-despues'; Compare-Case '3'; Wipe
'### 4. Encima de la 0.6.27 publica para todos, con las ordenes del boton de actualizar (8 y 9 miran las mismas fotos: claves y accesos)'
Setup $old '/S', '/AllUsers'; Pack 'prepara' '-Que', 'datos'; Use-App '0.6.27'; $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; if (!(Test-Path $run)) { New-Item $run | Out-Null }; Set-ItemProperty $run 'Draftboard' "`"$(App-Path)`" --minimized"
Photo 'caso4-antes'; Update-Reopening; Use-App '0.7.0' 'datos'; Photo 'caso4-despues'
foreach ($c in '8', '9') { foreach ($m in 'antes', 'despues') { Copy-Item "$Pack\fotos\caso4-$m.json" "$Pack\fotos\caso$c-$m.json" -Force } }; foreach ($c in '4', '8', '9') { Compare-Case $c }
'### 12. Volver a la 0.6.27 como dice la guia: apartar los datos, poner la copia v12 y pasar el instalador antiguo'
Photo 'caso12-antes'; $apart = "$env:TEMP\apartado"; New-Item -ItemType Directory -Force $apart | Out-Null; Get-ChildItem $Sitio.Datos -Filter 'lol-draft-advisor.db*' | Move-Item -Destination $apart
$copy = @(Get-ChildItem "$($Sitio.Datos)\backups" -Filter 'pre-v15-from-v12-*.db' | Sort-Object Name)[-1]; Copy-Item $copy.FullName "$($Sitio.Datos)\lol-draft-advisor.db"
Setup $old '/S', '/AllUsers'; Use-App '0.6.27' 'datos'; Photo 'caso12-despues'; Compare-Case '12'
'### 11a. Actualizar otra vez y desinstalar sin borrar datos'
Setup $new '/P', '/UPDATE'; Use-App '0.7.0'; Photo 'caso11a-antes'; Setup "$(Split-Path (App-Path))\uninstall.exe" '/S'; Start-Sleep 8; Photo 'caso11a-despues'; Compare-Case '11a'; Wipe
'### propia. Instalada solo para esta persona'
Setup $old '/S', '/CurrentUser'; Pack 'prepara' '-Que', 'datos'; Use-App '0.6.27'; Photo 'casopropia-antes'; Update-Reopening; Use-App '0.7.0'; Photo 'casopropia-despues'; Compare-Case 'propia'; Wipe
'### msi-no. Instalada con el MSI y, al actualizar, la persona dice que no a quitarlo'
$p = Start-Process msiexec -ArgumentList '/i', "`"$msi`"", '/qn' -Wait -PassThru; if ($p.ExitCode) { Fail "el MSI no se instala: $($p.ExitCode)" }
Pack 'prepara' '-Que', 'datos'; Use-App '0.6.27'; Photo 'casomsi-no-antes'; Setup $new $update -No; if (!($script:avisos -like 'MSI pregunta*')) { Fail 'el MSI no pregunto' }; if (!($script:avisos -like 'Aviso*previous version*Nothing was installed*' -or $script:avisos -like 'Aviso*anterior*No se ha instalado nada*')) { Fail 'el instalador no dice que no ha instalado nada' }
Use-App '0.6.27'; Photo 'casomsi-no-despues'; Compare-Case 'msi-no'
'### msi. La misma, diciendo que si'
Copy-Item "$Pack\fotos\casomsi-no-despues.json" "$Pack\fotos\casomsi-antes.json" -Force; Update-Reopening; Use-App '0.7.0'; Photo 'casomsi-despues'; Compare-Case 'msi'; Wipe

$need = '3', '4', '8', '9', '12', '11a', 'propia', 'msi-no', 'msi'; $missing = @($need | Where-Object { $script:hechos -notcontains $_ }); if ($missing) { Fail "casos sin hacer: $missing" }
'SIN PROBAR aqui: cuenta sin permisos de administrador, accesos de otro programa con nuestro nombre, y desinstalar marcando borrar datos.'
"FALLOS: $script:fallos"; exit $script:fallos
