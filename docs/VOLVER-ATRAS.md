# Volver a una versión anterior de la app

Regla única: **el ejecutable y los datos van juntos.** Cada versión de la app pone los datos a su versión y no hay camino de vuelta automático.

| Ejecutable | Versión de los datos |
|---|---|
| Draftboard 0.6.27 y anteriores | 12 o menos |
| Five Shift 0.7.0 | 15 |

- App nueva + datos viejos: bien. Hace una copia comprobada y los actualiza.
- App nueva + datos de otra **más** nueva: no abre. Avisa y no toca nada.
- App de datos 12 (o anterior) + datos 15: **los abre sin avisar.** Esa versión ya está hecha y no se puede arreglar. No lo hagas: pon antes la copia.

## Volver atrás

Se hace a mano. **«Restaurar» dentro de la app no sirve para esto:** la 0.6.27 abre sus datos antes de colocar la copia preparada, no puede cambiarlos y se queda en «Cargando el draft» (comprobado el 30/12/2026). No se pierde nada.

1. Misma cuenta de Windows de siempre. Cierra la app del todo (icono junto al reloj, Salir) y mira en el Administrador de tareas que no quede abierta.
2. Muestra las extensiones de los archivos en el Explorador.
3. Copia la carpeta `%APPDATA%\<identificador de la app>` entera a un sitio del disco que no se suba a la nube, y comprueba que ocupa lo mismo.
4. Busca en `backups` el `pre-v15-from-v12-….db` más reciente (acaba en `.db`, no en `.json`; vale un número menor de 12). **Si no hay, o solo hay v13 o v14, para:** no significa que los datos sean antiguos, puede ser una instalación que empezó con la 0.7.0. Comprueba que `sha256` y `version` de su `.json` coinciden con el archivo (`Get-FileHash`) y con la 12 o menos. Sin `.json`, o si no coincide, la copia no vale.
5. Mueve a esa copia, en una carpeta aparte, **todos** los archivos que empiecen por `lol-draft-advisor.db`. No borres ninguno.
6. Pon la copia del paso 4 en `%APPDATA%\<identificador de la app>` (no en la carpeta aparte) con el nombre exacto `lol-draft-advisor.db`.
7. Pasa el instalador antiguo con la misma opción que tenías (para todos o solo para mí), eligiendo «No desinstalar» y sin marcar el borrado de datos.
8. Abre la app y comprueba partidas, drafts, conversaciones y ajustes.

## Volver otra vez a la nueva

Abre el ejecutable nuevo: copia y actualiza los datos con los que estuviste en la antigua.
Lo que creaste con la nueva antes de volver atrás está en la carpeta que apartaste. Se recupera desde la app nueva, restaurando ese archivo. **Cambia** los datos, no los mezcla.

## Si la app no arranca

- Aviso «no ha podido guardar o poner al día tus datos»: los datos están intactos. Libera disco, cierra otras ventanas de la app y ábrela.
- Empezar de cero: abre el ejecutable con `--reset`. Antes hace una copia comprobada («antes de empezar de cero»). Si no puede, no borra nada y se cierra.
- Poner una copia a mano: los pasos 1 a 6 de «Volver atrás», con la copia que quieras, y abre la app nueva.

## Para quien programe

- Una migración publicada no se edita: la app rechaza copias cuya migración no coincide con la suya.
- Toda versión nueva guarda el ejecutable anterior junto a una copia de los datos de ese momento.
