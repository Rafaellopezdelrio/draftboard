# Only inside the disposable Windows. Checks and unlocks the installers, or puts the invented data in place.
#   prepara.ps1 -Que instaladores | datos | accesos
param([Parameter(Mandatory = $true)][ValidateSet('instaladores', 'datos', 'accesos')][string]$Que, [string]$Prueba)
. "$PSScriptRoot\comun.ps1" -Prueba $Prueba
if (Test-AppAbierta) { throw 'Cierra la app desde su icono junto al reloj (clic derecho, Salir) y repite.' }
$e = Get-Content "$Pack\esperado.json" -Raw -Encoding UTF8 | ConvertFrom-Json
switch ($Que) {
  'instaladores' {
    $to = if ($Prueba) { "$Prueba\instaladores" } else { "$Pack\instaladores" }; New-Item -ItemType Directory -Force $to | Out-Null
    foreach ($i in $e.instaladores) { $f = "$Pack\instaladores\$($i.archivo).NO-ABRIR"; if ((Get-FileHash $f).Hash -ne $i.huella) { throw "$($i.archivo): la huella no coincide. No lo uses." }; if ($f -ne "$to\$($i.archivo)") { Copy-Item $f "$to\$($i.archivo)" }; "listo $($i.archivo)" }
  }
  'datos' {
    if (Test-Path "$($Sitio.Datos)\lol-draft-advisor.db") { throw 'Ya hay una base. Vuelve al estado limpio antes: este paso nunca pisa datos.' }
    New-Item -ItemType Directory -Force $Sitio.Datos | Out-Null; Copy-Item "$Pack\datos\base-0627-inventada.db" "$($Sitio.Datos)\lol-draft-advisor.db"; 'puestos los datos inventados. Abre la 0.6.27 una vez y cierrala: asi cifra las claves.'
  }
  'accesos' { # a foreign icon with our new name: nothing may touch it
    $sh = New-Object -ComObject WScript.Shell; $app = $Sitio.Programas | Where-Object { Test-Path "$_\$Exe" } | Select-Object -First 1; if (!$app) { throw 'Instala antes la 0.6.27.' }
    $own = "$($Sitio.EscritorioPropio)\Draftboard.lnk"; $other = "$($Sitio.EscritorioPropio)\Five Shift.lnk"; if ((Test-Path $own) -or (Test-Path $other)) { throw 'Ya hay un acceso con ese nombre en tu escritorio.' }
    $l = $sh.CreateShortcut($own); $l.TargetPath = "$app\$Exe"; $l.Save()
    # both names cannot share a folder after renaming, so the foreign one lives in the Start menu
    $l = $sh.CreateShortcut("$($Sitio.InicioPropio)\Five Shift.lnk"); $l.TargetPath = "$env:WINDIR\System32\notepad.exe"; $l.Save(); 'puestos: Draftboard en tu escritorio (nuestro) y Five Shift en tu menu Inicio (del Bloc de notas).'
  }
}
