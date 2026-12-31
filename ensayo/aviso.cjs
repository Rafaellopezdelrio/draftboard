// Shared by manifiesto.cjs, retira-aviso.cjs and the rehearsal: is this the approved installer, and which values of worker.js are the update notice.
// As a command (code folder, .exe, .sig, version, approved sha256): node aviso.cjs <code folder> <installer.exe> <.sig> <version> <sha256>
const fs = require("fs"), path = require("path"), c = require("crypto");
const need = (ok, why) => { if (!ok) throw Error(why); }, sha = (d) => c.createHash("sha256").update(d).digest("hex");
const PAGES = "https://github.com/Rafaellopezdelrio/draftboard/releases/download/", fileOf = (v) => `Draftboard_${v}_x64-setup.exe`, urlOf = (v) => PAGES + `v${v}/${fileOf(v)}`;
const stable = (v) => need(/^\d+\.\d+\.\d+$/.test(v), "solo versiones estables: " + v);
/** Node skips what is not base64, the updater of the app does not. */
const strict = (s, what) => { const b = Buffer.from(s, "base64"); need(s && b.toString("base64") === s, what + ": no está bien codificado"); return b; };
const lines = (e, n) => { const l = strict(e, "la firma").toString("utf8").replace(/\r?\n$/, "").split(/\r?\n/); need(l.length === n && l[0].startsWith("untrusted comment: "), "la firma no tiene el formato esperado"); return l; };
/** The same checks as scripts/verify-release.mjs, plus the fingerprint that was approved. */
function checkInstaller({ pubkey, data, signature, version, approved }) {
  stable(version); need(/^[0-9a-f]{64}$/i.test(approved || ""), "falta la huella aprobada"); need(sha(data) === approved.toLowerCase(), "este instalador no es el aprobado: " + sha(data));
  const [, s, comment, global] = lines(signature, 4), pub = strict(lines(pubkey, 2)[1], "la llave"), sig = strict(s, "la firma"), all = strict(global, "la firma");
  need(pub.length === 42 && sig.length === 74 && all.length === 64 && sig.toString("ascii", 0, 2) === "ED" && comment.startsWith("trusted comment: "), "la firma no tiene el formato esperado");
  const key = c.createPublicKey({ format: "jwk", key: { kty: "OKP", crv: "Ed25519", x: pub.subarray(10).toString("base64url") } });
  need(pub.subarray(2, 10).equals(sig.subarray(2, 10)) && c.verify(null, c.createHash("blake2b512").update(data).digest(), key, sig.subarray(10)), "la firma no vale para este instalador");
  const meta = comment.slice("trusted comment: ".length), told = meta.split("\t"); need(c.verify(null, Buffer.concat([sig.subarray(10), Buffer.from(meta)]), key, all), "los datos firmados no valen");
  need(told.includes("file:" + fileOf(version)) && told.includes("version:" + version), "la firma es de otro archivo: " + meta);
}
/** What people get from the public page. */
async function download(version) { const r = await fetch(urlOf(version)); need(r.ok, `la descarga pública no responde (${r.status})`); return Buffer.from(await r.arrayBuffer()); }

// Each value is one string on its own; nothing else of the server is ever read or written.
const TEXT = '((?:[^"\\\\\\r\\n]|\\\\.)*)';
const FIELDS = { mark: ['export const WORKER_VERSION = "'], version: ['LATEST_VERSION = \\{\\s*version: "'], notes: ['LATEST_VERSION = \\{\\s*version: "[^"\\r\\n]+",\\s*notes:\\s*"'], pub_date: ['pub_date: "'], signature: ['signature:\\s*"'], url: ['url: "(?=https://github\\.com/Rafaellopezdelrio/draftboard/releases/download/)'] };
const find = (w, k) => { const all = [...w.matchAll(new RegExp(`(${FIELDS[k][0]})${TEXT}"`, "g"))]; need(all.length === 1, `no encuentro un único «${k}» en el servidor`); return all[0]; };
const read = (w) => Object.fromEntries(Object.keys(FIELDS).map((k) => [k, find(w, k)[2]]));
const write = (w, values) => { for (const [k, v] of Object.entries(values)) { need(!/["\r\n]/.test(v.replace(/\\./g, "")), `el valor de «${k}» rompería el servidor`); const m = find(w, k), at = m.index + m[1].length; w = w.slice(0, at) + v + w.slice(at + m[2].length); } return w; };
const EMPTY = Object.fromEntries(Object.keys(FIELDS).map((k) => [k, "-"]));
/** Writes a NEW file: never over one that exists, whatever its name looks like. */
function save(out, before, after) { need(write(before, EMPTY) === write(after, EMPTY), "cambiaría algo más que el aviso"); fs.writeFileSync(out, after, { flag: "wx" }); }
const run = (f) => f().catch((e) => { console.error("NO: " + e.message); process.exit(1); });
module.exports = { need, sha, stable, urlOf, checkInstaller, download, read, write, save, run };
if (require.main === module) run(async () => {
  const [repo, exe, sigf, version, approved] = process.argv.slice(2), pubkey = JSON.parse(fs.readFileSync(path.join(repo, "src-tauri/tauri.conf.json"), "utf8")).plugins.updater.pubkey;
  checkInstaller({ pubkey, data: fs.readFileSync(exe), signature: fs.readFileSync(sigf, "utf8").trim(), version, approved }); console.log("PASA  firma, version y huella aprobada", version, approved);
});
