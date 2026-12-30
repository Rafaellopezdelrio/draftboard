# Shared by the pack. Refuses to work on a computer that is not marked as disposable.
param([string]$Prueba)
$ErrorActionPreference = 'Stop'
if (!$Prueba) {
  if ((Test-Path 'D:\APPS\FiveShift-DEV') -or (Test-Path "$env:APPDATA\com.fiveshift.dev")) { throw 'Este es el PC de Rafa. El pack solo funciona en el Windows desechable.' }
  if (!(Test-Path 'C:\QA-DESECHABLE.txt')) { throw 'Falta C:\QA-DESECHABLE.txt. Creala a mano solo dentro del Windows desechable.' }
}
$Pack = Split-Path $PSCommandPath
# -Prueba <folder>: fake desktops, folders and registry, to test these scripts without touching Windows.
$Sitio = if ($Prueba) {
  @{ EscritorioPropio = "$Prueba\escritorio"; EscritorioComun = "$Prueba\escritorio-comun"; InicioPropio = "$Prueba\inicio"; InicioComun = "$Prueba\inicio-comun"; Datos = "$Prueba\roaming\com.draftboard.app"; DatosLocales = "$Prueba\local\com.draftboard.app"; Programas = @("$Prueba\pf\Draftboard", "$Prueba\local\Programs\Draftboard", "$Prueba\local\Draftboard") }
} else {
  @{ EscritorioPropio = [Environment]::GetFolderPath('Desktop', 'DoNotVerify'); EscritorioComun = [Environment]::GetFolderPath('CommonDesktopDirectory', 'DoNotVerify'); InicioPropio = [Environment]::GetFolderPath('Programs', 'DoNotVerify'); InicioComun = [Environment]::GetFolderPath('CommonPrograms', 'DoNotVerify'); Datos = "$env:APPDATA\com.draftboard.app"; DatosLocales = "$env:LOCALAPPDATA\com.draftboard.app"; Programas = @("$env:ProgramFiles\Draftboard", "$env:LOCALAPPDATA\Programs\Draftboard", "$env:LOCALAPPDATA\Draftboard") }
}
$Exe = 'lol-draft-advisor-app.exe'
function Test-AppAbierta { if ($Prueba) { $false } else { [bool](Get-Process 'lol-draft-advisor-app' -ErrorAction SilentlyContinue) } }
