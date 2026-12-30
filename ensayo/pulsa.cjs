// The public 0.6.27, already open on port 9333 and with internet: the update notice of the real server shows up by itself, and its button is pressed.
// node pulsa.cjs <version offered> [picture]
const { wait } = require("./usa.cjs"), { chromium } = require(process.env.QA_PLAYWRIGHT);
(async () => {
  const [version, shot] = process.argv.slice(2), at = "http://127.0.0.1:9333";
  for (let i = 0; i < 150 && !(await fetch(at + "/json/version").then((r) => r.ok, () => false)); i++) await wait(300);
  const b = await chromium.connectOverCDP(at, { noDefaults: true });
  let p; for (let i = 0; i < 75 && !p; i++) { p = b.contexts().flatMap((x) => x.pages()).find((x) => /tauri\.localhost\/(index\.html)?$/.test(x.url())); if (!p) await wait(200); }
  if (!p) throw Error("no hay ventana"); p.setDefaultTimeout(12000);
  // Only the notice matters here: that the 0.6.27 can be used is checked before, without internet.
  const now = await p.evaluate(() => window.__TAURI_INTERNALS__.invoke("plugin:app|version"));
  const button = p.getByRole("button", { name: /^(Instalar|Install)$/i }).first(), notice = p.locator("div.rounded-lg").filter({ has: button }).last();
  await button.waitFor({ timeout: 60000 }); const text = (await notice.innerText()).replace(/\s+/g, " ");
  if (shot) await p.screenshot({ path: shot, timeout: 4000 }).catch(() => {});
  if (now !== "0.6.27" || !text.includes(version)) throw Error(`desde la ${now} se ofrece: ${text}`);
  console.log(`PASA  la ${now} detecta la nueva sola | ${text}`);
  const gone = new Promise((r) => b.on("disconnected", () => r(true))); await button.click();
  const closed = await Promise.race([gone, wait(90000).then(async () => "sigue abierta: " + (await notice.innerText().catch(() => "?")).replace(/\s+/g, " "))]);
  if (closed !== true) throw Error(closed);
  console.log("PASA  al pulsar el boton baja el instalador y la app se cierra para ponerlo"); process.exit(0);
})().catch((e) => { console.log("FALLA " + e.message.slice(0, 300)); process.exit(1); });
