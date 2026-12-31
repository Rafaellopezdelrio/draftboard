// Opens an installed or isolated app like a user would, with only Riot's public pictures reachable, and closes it from inside.
// node usa.cjs <exe> mira [version]        -> the home screen is there, and it is that version
// node usa.cjs <exe> datos <version>      -> and the invented data of the pack opens: games, the last one's review and an old chat
// node usa.cjs <exe> limpia <version>     -> a new install: it asks for the legal notice, and once accepted the home screen is there
// node usa.cjs - abierta <version>        -> the one already open (with port 9333) shows the home screen; it is left open
// node usa.cjs <exe> restaura "datos v12"  -> My data > Automatic backups > Restore the copy "antes de actualizar" with that text, without restarting
const cp = require("child_process"), fs = require("fs"), os = require("os"), path = require("path");
const { chromium } = require(process.env.QA_PLAYWRIGHT || "../app/node_modules/playwright");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// QA_PUERTO: that port, given to the app by the computer's policy (see ensayo-windows.ps1). Without it, any free one.
const PORT = process.env.QA_PUERTO, at = (port) => "http://127.0.0.1:" + port, answers = (port) => fetch(at(port) + "/json/version").then((r) => r.ok, () => false);
const args = (port) => `--mute-audio --remote-debugging-port=${port} --remote-debugging-address=127.0.0.1 --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE tauri.localhost, EXCLUDE ipc.localhost, EXCLUDE 127.0.0.1, EXCLUDE ddragon.leagueoflegends.com"`;
/** The home screen takes a click on its menu. Words are not enough: the legal notice says "tier lists" too. Returns what is in the way. */
const home = async (p, clean) => {
  const button = (re) => p.getByRole("button", { name: re }).first(), has = (l) => l.isVisible().catch(() => false), menu = p.locator('nav[aria-label="Five Shift"], nav[aria-label="Draftboard"]').getByRole("button", { name: /Tier List/i }).first();
  const terms = button(/^(Acepto y empezar|Accept & start|Acepto los cambios|Accept the changes)$/), skip = button(/^(Saltar|Skip)/), news = button(/^(Entendido|Got it)$/); let asked = false;
  for (let i = 0; i < 40; i++) {
    if (await has(terms)) { if (!clean) return "pide otra vez las condiciones"; asked = true; await p.getByRole("checkbox").first().check(); await terms.click(); }
    else if (await has(news)) await news.click().catch(() => {});
    else if (await menu.click({ timeout: 1000 }).then(() => true, () => false)) { // for real: it has to go there and come back
      // Each screen by something only it has, not by the button that lights up.
      const list = p.getByRole("dialog").filter({ has: p.getByRole("heading", { name: "Tier List", exact: true }) }), start = p.getByTestId("simple-home").getByRole("heading").first(), back = p.locator('nav[aria-label="Five Shift"], nav[aria-label="Draftboard"]').getByRole("button", { name: /^(Inicio|Home)$/i }).first();
      const now = (l, state) => l.waitFor({ state, timeout: 8000 }).then(() => true, () => false);
      if (!(await now(list.getByRole("textbox").first(), "visible"))) return "el menu no abre la Tier List";
      await back.click().catch(() => {}); if (!(await now(list, "hidden")) || !(await now(start, "visible"))) return "no se puede volver al inicio";
      return clean && !asked ? "no pide las condiciones" : "";
    }
    else if (clean && asked && (await has(skip))) await skip.click().catch(() => {});
    await wait(500);
  }
  return "el menu no responde";
};
/** The one that is already open, untouched but for closing the news. */
async function open() {
  for (let i = 0; i < 100 && !(await answers(9333)); i++) await wait(300);
  const b = await chromium.connectOverCDP("http://127.0.0.1:9333", { noDefaults: true });
  try {
    let p; for (let i = 0; i < 75 && !p; i++) { p = b.contexts().flatMap((x) => x.pages()).find((x) => /tauri\.localhost\/(index\.html)?$/.test(x.url())); if (!p) await wait(200); }
    if (!p) throw Error("no hay ventana"); p.setDefaultTimeout(12000); const wrong = await home(p), version = await p.evaluate(() => window.__TAURI_INTERNALS__.invoke("plugin:app|version")).catch((e) => String(e));
    return { usable: !wrong, wrong, version, text: (await p.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 160) };
  } finally { await b.close().catch(() => {}); }
}
async function use(exe, act = async () => {}, shot, clean) {
  const wv = path.join(os.tmpdir(), "usa-wv-" + process.pid), port = path.join(wv, "EBWebView", "DevToolsActivePort"); fs.rmSync(port, { force: true });
  for (let i = 0; PORT && (await answers(PORT)); i++) { if (i === 50) throw Error("sigue abierta la de antes"); await wait(200); }
  const app = cp.spawn(exe, [], { stdio: "ignore", env: { ...process.env, NODE_OPTIONS: "", HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "", WEBVIEW2_USER_DATA_FOLDER: wv,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: args(PORT || 0) } });
  let b;
  try {
    for (let i = 0; i < 150 && !(PORT ? await answers(PORT) : fs.existsSync(port)); i++) { await wait(200); if (app.exitCode != null) throw Error("se cierra sola, codigo " + app.exitCode); }
    await wait(300); b = await chromium.connectOverCDP(at(PORT || fs.readFileSync(port, "utf8").split("\n")[0].trim()), { noDefaults: true });
    let p; for (let i = 0; i < 75 && !p; i++) { p = b.contexts().flatMap((x) => x.pages()).find((x) => /tauri\.localhost\/(index\.html)?$/.test(x.url())); if (!p) await wait(200); }
    if (!p) throw Error("no hay ventana"); p.setDefaultTimeout(12000);
    let text = "", wrong = await home(p, clean); await wait(2500); text = (await p.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ");
    if (!wrong && /Cargando el draft|No pude cargar|no ha podido guardar|could not save/i.test(text)) wrong = "la pantalla avisa de un fallo"; const usable = !wrong; const version = await p.evaluate(() => window.__TAURI_INTERNALS__.invoke("plugin:app|version")).catch((e) => String(e)), got = usable ? await act(p) : undefined;
    if (shot) await p.screenshot({ path: shot, timeout: 4000 }).catch(() => {});
    await p.evaluate(() => void window.__TAURI_INTERNALS__.invoke("plugin:process|exit", { code: 0 })).catch(() => {}); for (let i = 0; i < 25 && app.exitCode == null; i++) await wait(150);
    return { usable, wrong, version, text: text.slice(0, 160), got };
  } catch (e) {
    const pages = b ? b.contexts().flatMap((x) => x.pages()) : [];
    const seen = await Promise.all(pages.map(async (x) => x.url() + " «" + (await Promise.race([x.locator("body").innerText().catch(() => "?"), wait(2000).then(() => "no contesta")])).replace(/\s+/g, " ").slice(0, 60) + "»"));
    throw Error(`${e.message.slice(0, 160)} | codigo de salida ${app.exitCode}, conectado ${!!b}, ventanas: ${seen.join(", ") || "ninguna"}`);
  } finally {
    const left = app.exitCode == null; if (left) app.kill(); await b?.close().catch(() => {}); await wait(800);
    // Its own temporary folder: not being able to delete it says nothing about the app, and must not replace the result.
    try { fs.rmSync(wv, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { console.log(`AVISO no se borra la carpeta temporal del ensayo (${e.code}); la app se cerro sola: ${!left}`); }
  }
}
/** What the way-back guide tells the player to do. Returns the rows they see. */
const restore = (mark) => async (p) => {
  const news = p.getByRole("button", { name: "Entendido" }); if (await news.isVisible().catch(() => false)) await news.click();
  await p.keyboard.press("Control+k"); await p.keyboard.type("privacidad"); await wait(600); await p.keyboard.press("Enter"); await p.getByText("Backups automáticos").waitFor(); await wait(700);
  const rows = (await p.locator("li", { hasText: "antes de actualizar" }).allInnerTexts()).map((x) => x.replace(/\s+/g, " "));
  await p.locator("li", { hasText: "antes de actualizar" }).filter({ hasText: mark }).first().getByRole("button", { name: "Restaurar" }).click();
  await p.getByRole("alertdialog").getByRole("button", { name: "Restaurar" }).click(); await p.getByText("Copia lista para restaurar").waitFor(); return rows;
};
/** The invented data can be used, not only counted: the games are listed, the last one opens and an old chat reads. Returns what is missing. */
const data = (version) => async (p) => {
  const old = version === "0.6.27", missing = [], text = async () => (await p.locator("body").innerText()).replace(/\s+/g, " ");
  const sees = async (what, re) => { for (let i = 0; i < 24; i++) { if (re.test(await text())) return; await wait(500); } missing.push(what); };
  const news = p.getByRole("button", { name: "Entendido" }); if (await news.isVisible().catch(() => false)) await news.click();
  await sees("historial", /Ver todas \(30\)/i); await sees("última partida", /VICTORIA CON GRAVES/i);
  await p.getByRole("button", { name: "Ver el repaso completo" }).click(); await sees("repaso de esa partida", old ? /COACH .*W · SoloQ/i : /Graves · SoloQ · Victoria · 6\/3\/5/i);
  await p.keyboard.press("Escape"); await p.getByRole("button", { name: /^(Coach · Chat|AI Coach)$/ }).first().click(); await p.getByRole("button", { name: /^Historial$/i }).last().click();
  if (old) await p.getByText("charla inventada 0").first().click();
  else { // 0.6.27 never kept whose a chat was: they wait in their own list
    await p.getByText(/Archivo sin cuenta \(2\)/i).click(); await p.getByTestId("unowned-archive").locator("div.rounded-md", { hasText: "charla inventada 0" }).getByRole("button", { name: "Leer" }).click();
  }
  await sees("mensajes del chat", /hola 0.*hola 1/);
  return missing;
};
module.exports = { use, restore, data, wait, home };
if (require.main === module) (async () => {
  const [exe, what, arg] = process.argv.slice(2); if (what === "argumentos") return console.log(args(PORT));
  const r = what === "abierta" ? await open() : await use(exe, what === "restaura" ? restore(arg) : what === "datos" ? data(arg) : undefined, process.env.QA_FOTO, what === "limpia");
  const ok = r.usable && (what === "restaura" ? r.got?.some((x) => x.includes(arg)) : (!arg || r.version === arg) && (what !== "datos" || r.got?.length === 0));
  console.log((ok ? "PASA  " : "FALLA ") + what + " | " + JSON.stringify(r)); process.exit(ok ? 0 : 1);
})().catch((e) => { console.log("FALLA " + e.message.slice(0, 300)); process.exit(1); });
