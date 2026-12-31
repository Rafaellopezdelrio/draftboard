// The icon inside the program. On Windows the tray, the window and the shortcuts all show that one: lib.rs gives the tray
// default_window_icon(), and Tauri reads it from the program itself when it runs.
// node bandeja.cjs <program.exe> <production icon.ico> <DEV icon.ico>
const fs = require("fs"), [exe, prod, dev] = process.argv.slice(2), program = fs.readFileSync(exe);
const pictures = (file) => { const f = fs.readFileSync(file); return Array.from({ length: f.readUInt16LE(4) }, (_, i) => { const at = f.readUInt32LE(18 + 16 * i); return f.subarray(at, at + f.readUInt32LE(14 + 16 * i)); }); };
const all = pictures(prod).length, p = pictures(prod).filter((x) => program.includes(x)).length, d = pictures(dev).filter((x) => program.includes(x)).length, ok = p === all && !d;
console.log(`${ok ? "PASA " : "FALLA"} icono del programa: ${p} de ${all} tamanos de PRODUCCION, ${d} de DEV`); process.exit(ok ? 0 : 1);