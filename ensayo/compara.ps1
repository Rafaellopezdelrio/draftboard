# Decides PASA / FALLA for a case from its two pictures. What only eyes can see is listed at the end.
#   powershell -ExecutionPolicy Bypass -File compara.ps1 -Caso 4
param([Parameter(Mandatory = $true)][ValidateSet('3', '4', '5', '6', '8', '9', '11a', '11b', '12', 'propia', 'msi-no', 'msi')][string]$Caso, [string]$Prueba)
. "$PSScriptRoot\comun.ps1" -Prueba $Prueba
$dir = if ($Prueba) { "$Prueba\fotos" } else { "$Pack\fotos" }
function Read-Foto($n) { $f = "$dir\caso$Caso-$n.json"; if (!(Test-Path $f)) { throw "Falta la foto caso$Caso-$n" }; Get-Content $f -Raw -Encoding UTF8 | ConvertFrom-Json }
$a = Read-Foto 'antes'; $d = Read-Foto 'despues'; $e = Get-Content "$Pack\esperado.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$script:mal = 0
function Check([string]$Que, [bool]$Bien, $Dato) { if (!$Bien) { $script:mal++ }; "$(if ($Bien) { 'PASA ' } else { 'FALLA' }) $Que$(if (!$Bien) { ' | ' + (ConvertTo-Json $Dato -Compress -Depth 5) })" }
function Same($x, $y) { (ConvertTo-Json $x -Compress -Depth 6) -eq (ConvertTo-Json $y -Compress -Depth 6) }
$ours = { param($f, $n) @($f.accesos | Where-Object { $_.nuestro -and ($_.nombre -eq $n -or !$n) }) }
$foreign = { param($f) @($f.accesos | Where-Object { !$_.nuestro }) }
$icons = { param($f, $where) @((& $ours $f) | Where-Object { $_.donde -like "$where*" }).Count }
function Same-Data($x, $y) { (Same $x.base.cuantos $y.base.cuantos) -and (Same $x.base.contenido $y.base.contenido) }
# Every setting there was before keeps its value; the new version adds these and no other, and may note that its news were read.
function Same-Settings {
  $cut = '; (?=[^\s=;]+=)'; $now = @($d.base.ajustes -split $cut); $old = @($a.base.ajustes -split $cut -replace '^lastChangelogVersionShown=.*', $(if ($now -ccontains 'lastChangelogVersionShown="0.7.0"') { 'lastChangelogVersionShown="0.7.0"' } else { '$0' })); $names = @($old | ForEach-Object { ($_ -split '=')[0] })
  !@($old | Where-Object { $now -cnotcontains $_ }) -and !@($now | ForEach-Object { ($_ -split '=')[0] } | Where-Object { $names -cnotcontains $_ -and $e.ajustesNuevos -cnotcontains $_ })
}
# What is of this person and not of the games: the account it follows, and the four keys.
function Check-Mine {
  Check 'la cuenta es la misma' ($a.base.cuenta -and $a.base.cuenta -ceq $d.base.cuenta) $d.base.cuenta
  Check 'las 4 claves siguen cifradas y se abren' (@($d.base.claves.PSObject.Properties | Where-Object { $_.Value -eq 'buena, cifrada' }).Count -eq 4) $d.base.claves
}
function Without-News([string]$Settings) { @($Settings -split '; (?=[^\s=;]+=)' | Where-Object { $_ -notlike 'lastChangelogVersionShown=*' }) -join '; ' }
function Check-New { # the 0.7.0 is there, once, with its own name
  Check 'una sola app, la 0.7.0, llamada Five Shift' (@($d.apps).Count -eq 1 -and $d.apps[0].version -eq '0.7.0' -and $d.apps[0].nombre -eq 'Five Shift' -and !$d.apps[0].msi) $d.apps
  Check 'un solo programa, y es el del candidato' (@($d.programas).Count -eq 1 -and $d.programas[0].huella -eq $e.programa070) $d.programas
  Check 'ningun acceso nuestro dice Draftboard ni esta roto' (@((& $ours $d) | Where-Object { $_.nombre -ne 'Five Shift' -or !$_.funciona }).Count -eq 0) $d.accesos
  Check 'como mucho un icono en el escritorio y uno en Inicio' ((& $icons $d 'Escritorio') -le 1 -and (& $icons $d 'Inicio') -eq 1) $d.accesos
  Check 'los accesos de otros programas siguen' (Same (& $foreign $a) (& $foreign $d)) $d.accesos
}
function Check-Kept { # needs the app opened once after updating
  Check 'los datos inventados estaban antes' ($null -ne $a.base -and (Same $a.base.cuantos $e.cuantos)) $a.base
  Check 'la base paso a la v15 y esta sana' ($d.base.version -eq 15 -and $d.base.integridad -eq 'ok') $d.base
  Check 'partidas, drafts, chats, memoria y planes: identicos, fila a fila' (Same-Data $a $d) $d.base
  Check 'cada cosa sigue siendo de su cuenta, y cada draft apunta a su partida' ((Same @($d.base.duenos) @($e.duenos)) -and $d.base.enlacesRotos -eq 0) $d.base.duenos
  Check 'los ajustes son los mismos, mas los de la version nueva' (Same-Settings) $d.base.ajustes
  $k = @($d.copiasSanas | Where-Object { $_.archivo -like 'pre-v15-from-v12-*' })
  Check 'hay copia de antes de actualizar, sana y con todo' ($k.Count -ge 1 -and !@($k | Where-Object { !$_.huella -or $_.version -ne 12 -or $_.integridad -ne 'ok' -or !(Same $_.cuantos $a.base.cuantos) -or !(Same $_.contenido $a.base.contenido) -or $_.cuenta -cne $a.base.cuenta -or $_.ajustes -cne $a.base.ajustes -or !(Same $_.claves $a.base.claves) })) $k
  Check-Mine
}
switch ($Caso) {
  '3' { Check 'antes no habia nada' (@($a.apps).Count -eq 0 -and !$a.carpetaDatos -and @($a.programas).Count -eq 0) $a; Check-New; Check 'al abrirla creo su base, v15 y sana' ($d.base.version -eq 15 -and $d.base.integridad -eq 'ok') $d.base; Check 'no se puso sola en el arranque' (@($d.arranque).Count -eq 0) $d.arranque }
  '4' { Check 'antes estaba la 0.6.27 para todos' (@($a.apps).Count -eq 1 -and $a.apps[0].version -eq '0.6.27' -and $a.apps[0].para -eq 'todos') $a.apps; Check-New; Check 'misma carpeta y para todos' ($d.programas[0].carpeta -eq $a.programas[0].carpeta -and $d.apps[0].para -eq 'todos') $d.programas; Check-Kept }
  '5' { Check 'cuenta sin permisos de administrador' (!$a.administrador) $a.administrador; Check 'la app estaba puesta para todos' (@($a.apps).Count -eq 1 -and $a.apps[0].para -eq 'todos') $a.apps; foreach ($k in 'apps', 'programas', 'accesos', 'arranque', 'base', 'copias') { Check "sin cambios: $k" (Same $a.$k $d.$k) $d.$k } }
  '6' { Check 'antes: un Draftboard propio, un Five Shift ajeno y arranque puesto' (@((& $ours $a 'Draftboard') | Where-Object { $_.donde -eq 'EscritorioPropio' }).Count -eq 1 -and @((& $foreign $a) | Where-Object { $_.nombre -eq 'Five Shift' }).Count -eq 1 -and @($a.arranque).Count -eq 1) $a.accesos; Check-New; Check 'el arranque sigue igual' (Same $a.arranque $d.arranque) $d.arranque }
  '8' { Check 'las 4 claves inventadas estaban cifradas antes' (@($a.base.claves.PSObject.Properties | Where-Object { $_.Value -eq 'buena, cifrada' }).Count -eq 4) $a.base.claves; Check 'las 4 siguen y se abren' (@($d.base.claves.PSObject.Properties | Where-Object { $_.Value -eq 'buena, cifrada' }).Count -eq 4) $d.base.claves; Check-Kept }
  '9' { Check 'antes estaba la 0.6.27' ($a.apps[0].version -eq '0.6.27') $a.apps; Check-New; Check 'no aparecen iconos nuevos en el escritorio' ((& $icons $d 'Escritorio') -le (& $icons $a 'Escritorio')) $d.accesos; Check 'el arranque sigue igual' (Same $a.arranque $d.arranque) $d.arranque; Check-Kept }
  { $_ -like '11*' } {
    Check 'antes estaba la 0.7.0' ($a.apps[0].version -eq '0.7.0') $a.apps; Check 'ya no hay app, programa ni arranque' (@($d.apps).Count -eq 0 -and @($d.programas).Count -eq 0 -and @($d.arranque).Count -eq 0) $d
    Check 'no queda ningun acceso nuestro' (@(& $ours $d).Count -eq 0) $d.accesos; Check 'los accesos de otros programas siguen' (Same (& $foreign $a) (& $foreign $d)) $d.accesos
    if ($Caso -eq '11a') { Check 'sin marcar borrar datos: todo sigue, tambien las copias' ((Same $a.base $d.base) -and (Same $a.copias $d.copias) -and $d.carpetaDatos) $d.base } else { Check 'marcando borrar datos: no queda ninguna de las dos carpetas' (!$d.carpetaDatos -and !$d.carpetaLocal) $d }
  }
  'propia' { Check 'antes estaba la 0.6.27, solo para esta persona' (@($a.apps).Count -eq 1 -and $a.apps[0].version -eq '0.6.27' -and $a.apps[0].para -eq 'usuario') $a.apps; Check-New; Check 'misma carpeta y sigue siendo solo suya' ($d.programas[0].carpeta -eq $a.programas[0].carpeta -and $d.apps[0].para -eq 'usuario') $d.programas; Check-Kept }
  'msi-no' { Check 'antes estaba la 0.6.27 del MSI' (@($a.apps).Count -eq 1 -and $a.apps[0].msi -and $a.apps[0].version -eq '0.6.27') $a.apps; foreach ($k in 'apps', 'programas', 'accesos', 'arranque', 'copias') { Check "sin cambios: $k" (Same $a.$k $d.$k) $d.$k }; Check 'los datos siguen en la v12, iguales' ($d.base.version -eq 12 -and $d.base.integridad -eq 'ok' -and (Same-Data $a $d)) $d.base; Check 'los ajustes son los mismos' ((Without-News $a.base.ajustes) -ceq (Without-News $d.base.ajustes)) $d.base.ajustes; Check-Mine }
  'msi' { Check 'antes estaba la 0.6.27 del MSI' (@($a.apps).Count -eq 1 -and $a.apps[0].msi -and $a.apps[0].version -eq '0.6.27') $a.apps; Check-New; Check-Kept }
  '12' {
    Check 'antes estaba la 0.7.0 con la base v15' ($a.apps[0].version -eq '0.7.0' -and $a.base.version -eq 15) $a.apps; Check 'una sola app, la 0.6.27' (@($d.apps).Count -eq 1 -and $d.apps[0].version -eq '0.6.27' -and @($d.programas).Count -eq 1 -and $d.programas[0].huella -eq $e.programa0627) $d.apps
    Check 'la base vuelve a la v12, sana y entera' ($d.base.version -eq 12 -and $d.base.integridad -eq 'ok' -and (Same-Data $a $d)) $d.base; Check-Mine; $first = Get-Content "$dir\caso4-antes.json" -Raw -Encoding UTF8 | ConvertFrom-Json
    Check 'los ajustes vuelven a ser los de antes de actualizar' ((Without-News $first.base.ajustes) -ceq (Without-News $d.base.ajustes)) $d.base.ajustes
    Check 'todos los accesos que quedan funcionan (puede seguir alguno llamado Five Shift: lo dice la guia)' (@(& $ours $d).Count -ge 1 -and @((& $ours $d) | Where-Object { !$_.funciona }).Count -eq 0) $d.accesos
  }
}
"$(if ($script:mal) { "CASO $Caso - FALLA ($($script:mal))" } else { "CASO $Caso - PASA lo automatico" }). Marca ahora lo que se mira a ojo en CHECKLIST.md."
exit $script:mal
