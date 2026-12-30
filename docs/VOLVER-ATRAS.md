# Volver a una versión anterior de la app

Regla única: **el ejecutable y los datos van juntos.** Cada versión de la app pone los datos a su versión y no hay camino de vuelta automático.

| Ejecutable | Versión de los datos |
|---|---|
| Draftboard 0.6.27 y anteriores | 12 o menos |
| Five Shift 0.7.0 | 15 |

- App nueva + datos viejos: bien. Hace una copia comprobada y los actualiza.
- App nueva + datos de otra **más** nueva: no abre. Avisa y no toca nada.
- App de datos 12 (o anterior) + datos 15: **los abre sin avisar.** Esa versión ya está hecha y no se puede arreglar. No lo hagas: restaura antes.

## Volver atrás

1. En la app nueva: `Ctrl+K` → «Mis datos / privacidad» → «Backups automáticos».
2. Elige la copia **«antes de actualizar» que diga «datos v12»** (o un número menor) → Restaurar → confirmar.
   Si una actualización se cortó puede haber también una v13 o v14: la 0.6.27 no las abre.
   La app guarda antes otra copia de lo que tienes ahora («antes de restaurar»).
3. **No pulses «Reiniciar ahora».** Cierra la app del todo (icono junto al reloj → Salir).
4. Abre el ejecutable antiguo. Él pone los datos restaurados en su sitio.

Si pulsas «Reiniciar ahora» sin querer: no se pierde nada. La app nueva vuelve a actualizar los datos, con otra copia. Repite desde el paso 1.

## Volver otra vez a la nueva

Abre el ejecutable nuevo: copia y actualiza los datos con los que estuviste en la antigua.
Lo que creaste con la nueva antes de volver atrás está en la copia «antes de restaurar». Restaurarla **cambia** los datos, no los mezcla.

## Si la app no arranca

- Aviso «no ha podido guardar o poner al día tus datos»: los datos están intactos. Libera disco, cierra otras ventanas de la app y ábrela.
- Empezar de cero: abre el ejecutable con `--reset`. Antes hace una copia comprobada («antes de empezar de cero»). Si no puede, no borra nada y se cierra.
- A mano, con la app cerrada, en `%APPDATA%\<identificador de la app>`: aparta a otra carpeta **todos** los archivos que empiecen por `lol-draft-advisor.db` (también `.pending-restore` si está) y pon la copia de `backups\` con el nombre `lol-draft-advisor.db`. Para la 0.6.27, una `pre-v15-from-v12-…db` (o de un número menor).

## Para quien programe

- Una migración publicada no se edita: la app rechaza copias cuya migración no coincide con la suya.
- Toda versión nueva guarda el ejecutable anterior junto a una copia de los datos de ese momento.
