# Takes a picture of the installation: apps, icons, start-up entry, program, data. Only reads; writes fotos\<Nombre>.json.
#   powershell -ExecutionPolicy Bypass -File foto.ps1 -Nombre caso4-antes
param([Parameter(Mandatory = $true)][string]$Nombre, [string]$Prueba)
. "$PSScriptRoot\comun.ps1" -Prueba $Prueba
if (Test-AppAbierta) { throw 'Cierra la app desde su icono junto al reloj (clic derecho, Salir) y repite.' }
Add-Type -AssemblyName System.Security
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Sqlite {
  const string L = "winsqlite3.dll";
  [DllImport(L, CallingConvention = CallingConvention.StdCall)] static extern int sqlite3_open_v2(byte[] f, out IntPtr db, int flags, IntPtr vfs);
  [DllImport(L, CallingConvention = CallingConvention.StdCall)] static extern int sqlite3_prepare_v2(IntPtr db, byte[] q, int n, out IntPtr st, IntPtr tail);
  [DllImport(L, CallingConvention = CallingConvention.StdCall)] static extern int sqlite3_step(IntPtr st);
  [DllImport(L, CallingConvention = CallingConvention.StdCall)] static extern IntPtr sqlite3_column_text(IntPtr st, int i);
  [DllImport(L, CallingConvention = CallingConvention.StdCall)] static extern int sqlite3_column_bytes(IntPtr st, int i);
  [DllImport(L, CallingConvention = CallingConvention.StdCall)] static extern int sqlite3_finalize(IntPtr st);
  [DllImport(L, CallingConvention = CallingConvention.StdCall)] static extern int sqlite3_close_v2(IntPtr db);
  static byte[] Z(string s) { return Encoding.UTF8.GetBytes(s + "\0"); }
  public static string One(string file, string sql) {
    IntPtr db, st; if (sqlite3_open_v2(Z(file), out db, 2, IntPtr.Zero) != 0) throw new Exception("no se abre la base");
    try {
      if (sqlite3_prepare_v2(db, Z(sql), -1, out st, IntPtr.Zero) != 0) throw new Exception("consulta que no vale: " + sql);
      try { int r = sqlite3_step(st); if (r == 101) return null; if (r != 100) throw new Exception("la base falla (" + r + "): " + sql); IntPtr p = sqlite3_column_text(st, 0); if (p == IntPtr.Zero) return null; byte[] b = new byte[sqlite3_column_bytes(st, 0)]; Marshal.Copy(p, b, 0, b.Length); return Encoding.UTF8.GetString(b); }
      finally { sqlite3_finalize(st); }
    } finally { sqlite3_close_v2(db); }
  }
}
'@
$inventadas = @{ groqApiKey = 'gsk_INVENTADA0000groq'; anthropicApiKey = 'sk-ant-INVENTADA0000anthropic'; geminiApiKey = 'AIzaINVENTADA0000gemini'; riot = 'RGAPI-INVENTADA0000riot' }
function Read-Clave([string]$Valor, [string]$Esperada) {
  if (!$Valor) { return 'vacia' }
  if (!$Valor.StartsWith('dpapi:')) { if ($Valor -ceq $Esperada) { return 'buena, sin cifrar' } else { return 'otra, sin cifrar' } }
  try { $t = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($Valor.Substring(6)), $null, 'CurrentUser')) } catch { return 'cifrada, no se abre' }
  if ($t -ceq $Esperada) { 'buena, cifrada' } else { 'otra, cifrada' }
}
function Read-Base([string]$File) { # from a throwaway copy, so the real one is never opened
  $t = Join-Path $env:TEMP ('foto-' + [guid]::NewGuid() + '.db')
  foreach ($e in '', '-wal') { if (Test-Path "$File$e") { Copy-Item "$File$e" "$t$e" } }
  try {
    $n = [ordered]@{}; foreach ($x in 'matches', 'drafts', 'ai_memory', 'chat_conversations', 'chat_messages', 'lesson_plans') { $n[$x] = [int][Sqlite]::One($t, "SELECT count(*) FROM $x") }
    $c = [ordered]@{}; foreach ($x in $columnas.Keys) { $q = ($columnas[$x] -split ',' | ForEach-Object { "quote($_)" }) -join " || ',' || "; $all = [Sqlite]::One($t, "SELECT group_concat(r, char(10)) FROM (SELECT $q AS r FROM $x ORDER BY r)"); $c[$x] = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes("$all"))) }
    $k = [ordered]@{}; foreach ($x in 'groqApiKey', 'anthropicApiKey', 'geminiApiKey') { $v = [Sqlite]::One($t, "SELECT value FROM preferences WHERE key = '$x'"); $k[$x] = Read-Clave $(if ($v) { $v.Trim('"') }) $inventadas[$x] }
    $k['riot'] = Read-Clave ([Sqlite]::One($t, 'SELECT api_key FROM riot_config WHERE id = 1')) $inventadas.riot
    $v = [int][Sqlite]::One($t, 'SELECT max(version) FROM _sqlx_migrations WHERE success = 1')
    # Whose each row is, and which game each draft points to: only the v15 knows.
    $own = $null; $lost = $null
    if ($v -ge 15) {
      $own = @([Sqlite]::One($t, @'
SELECT group_concat(r, char(10)) FROM (
  SELECT 'draft ' || d.id || ' de ' || ifnull(d.account, '-') || ' ' || ifnull(d.region, '-') || ' ' || ifnull(d.game_id, '-') || ' -> ' || ifnull(m.match_id || ' de ' || ifnull(m.account, '-'), '-') AS r, 1 AS o, d.id AS i FROM drafts d LEFT JOIN matches m ON m.id = d.match_row
  UNION ALL SELECT 'partidas de ' || ifnull(account, '-') || ' ' || ifnull(region, '-') || ': ' || count(*), 2, min(id) FROM matches GROUP BY account, region
  UNION ALL SELECT 'memoria ' || id || ' de ' || ifnull(account, '-'), 3, id FROM ai_memory
  UNION ALL SELECT 'chat ' || id || ' de ' || ifnull(account, '-'), 4, id FROM chat_conversations
  UNION ALL SELECT 'plan ' || id || ' de ' || ifnull(account, '-'), 5, id FROM lesson_plans ORDER BY o, i)
'@) -split "`n")
      $lost = [int][Sqlite]::One($t, 'SELECT count(*) FROM drafts d LEFT JOIN matches m ON m.id = d.match_row WHERE d.match_id IS NOT m.match_id')
    }
    [ordered]@{
      cuenta = [Sqlite]::One($t, "SELECT quote(region) || ' ' || quote(riot_id_name) || ' ' || quote(riot_id_tag) || ' ' || quote(puuid) FROM riot_config WHERE id = 1"); version = $v; duenos = $own; enlacesRotos = $lost; integridad = [Sqlite]::One($t, 'PRAGMA integrity_check'); cuantos = $n; contenido = $c
      ganadas = [int][Sqlite]::One($t, 'SELECT ifnull(sum(win), 0) FROM matches'); textos = [Sqlite]::One($t, "SELECT group_concat(content, '|') FROM (SELECT content FROM chat_messages ORDER BY id)")
      ajustes = [Sqlite]::One($t, "SELECT group_concat(key || '=' || value, '; ') FROM (SELECT key, value FROM preferences WHERE key NOT LIKE '%ApiKey' ORDER BY key)"); claves = $k
    }
  } finally { foreach ($e in '', '-wal', '-shm', '-journal') { Remove-Item "$t$e" -Force -ErrorAction SilentlyContinue } }
}
$columnas = [ordered]@{ matches = 'match_id,champion_id,win,kills,deaths,assists,cs,duration_sec,end_ts_ms,queue_id,position,opponent_champion_id,vision_score,gold_earned,account'; drafts = 'id,ts_ms,ally_keys,enemy_keys,banned_keys,picked_key,suggested_keys,followed_suggestion,match_id,team_mode,team_style'; ai_memory = 'id,kind,category,content,match_id,champion_id,created_ts_ms,expires_ts_ms'; chat_conversations = 'id,title,created_ts_ms,updated_ts_ms'; chat_messages = 'id,conversation_id,role,content,ts_ms'; lesson_plans = 'id,created_ts_ms,weakest_area,archetype,plan_text,completed' }
$programas = @($Sitio.Programas | Where-Object { Test-Path "$_\$Exe" } | ForEach-Object { [ordered]@{ carpeta = $_; version = (Get-Item "$_\$Exe").VersionInfo.ProductVersion; huella = (Get-FileHash "$_\$Exe").Hash } })
$sh = New-Object -ComObject WScript.Shell; $accesos = @()
foreach ($d in 'EscritorioPropio', 'EscritorioComun', 'InicioPropio', 'InicioComun') {
  if (!(Test-Path $Sitio[$d])) { continue }
  foreach ($f in Get-ChildItem $Sitio[$d] -Filter *.lnk -Recurse -ErrorAction SilentlyContinue) {
    $to = $sh.CreateShortcut($f.FullName).TargetPath; $ours = [bool]($to -and (Split-Path $to -Leaf) -eq $Exe)
    if ($ours -or $f.BaseName -match 'Draftboard|Five Shift') { $accesos += [ordered]@{ donde = $d; nombre = $f.BaseName; nuestro = $ours; funciona = [bool]($to -and (Test-Path $to)) } }
  }
}
if ($Prueba) { $reg = Get-Content "$Prueba\registro.json" -Raw | ConvertFrom-Json; $apps = @($reg.apps); $arranque = @($reg.arranque) }
else {
  $apps = @(foreach ($r in 'HKLM:\Software', 'HKLM:\Software\WOW6432Node', 'HKCU:\Software') { Get-ItemProperty "$r\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match '^(Draftboard|Five Shift)' } | ForEach-Object { [ordered]@{ para = $(if ($r -like 'HKLM*') { 'todos' } else { 'usuario' }); nombre = $_.DisplayName; version = $_.DisplayVersion; msi = ($_.PSChildName -like '{*') } } })
  $run = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue; $arranque = @(if ($run) { $run.PSObject.Properties | Where-Object { $_.Name -match 'Draftboard|Five Shift' } | ForEach-Object { "$($_.Name) = $($_.Value)" } })
}
$db = "$($Sitio.Datos)\lol-draft-advisor.db"
$foto = [ordered]@{
  nombre = $Nombre; hora = (Get-Date).ToString('s'); windows = [Environment]::OSVersion.Version.ToString(); administrador = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators')
  apps = $apps; programas = $programas; accesos = $accesos; arranque = $arranque
  carpetaDatos = (Test-Path $Sitio.Datos); carpetaLocal = (Test-Path $Sitio.DatosLocales); base = $(if (Test-Path $db) { Read-Base $db })
  copiasSanas = @(Get-ChildItem "$($Sitio.Datos)\backups" -Filter *.db -ErrorAction SilentlyContinue | ForEach-Object { # a file with the right name may be empty or damaged
    $j = [IO.Path]::ChangeExtension($_.FullName, 'json'); $m = if (Test-Path $j) { Get-Content $j -Raw | ConvertFrom-Json }; $c = try { Read-Base $_.FullName } catch { $null }
    [ordered]@{ archivo = $_.Name; huella = [bool]($m -and $m.sha256 -eq (Get-FileHash $_.FullName).Hash); version = $c.version; integridad = $c.integridad; cuantos = $c.cuantos; contenido = $c.contenido; cuenta = $c.cuenta; ajustes = $c.ajustes; claves = $c.claves } })
  copias = @(Get-ChildItem "$($Sitio.Datos)\backups" -Filter *.db -ErrorAction SilentlyContinue | ForEach-Object Name)
}
$dir = if ($Prueba) { "$Prueba\fotos" } else { "$Pack\fotos" }; New-Item -ItemType Directory -Force $dir | Out-Null
[IO.File]::WriteAllText("$dir\$Nombre.json", ($foto | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding($true)))
"Guardada fotos\$Nombre.json | apps $($apps.Count), programas $($programas.Count), accesos $($accesos.Count), base $(if ($foto.base) { 'v' + $foto.base.version } else { 'no hay' }), copias $($foto.copias.Count)"
