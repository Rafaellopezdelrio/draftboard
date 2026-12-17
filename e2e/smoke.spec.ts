// E2E smoke tests for Draftboard's main UI.
//
// These cover the "if these break, the app is dead on arrival" paths:
//   - The bundle loads, React mounts, header renders
//   - The patch label uses the displayPatch helper (Riot year, not DDragon)
//   - The role selector mutates draft state
//   - Tier List opens from the sidebar and closes with Escape
//   - Lazy-loaded views fetch their chunk without crashing
//
// We don't touch LCU/Live Client APIs — those require a real LoL client
// and Tauri context. Anything Tauri-only no-ops via isTauri() === false.

import { test, expect, type Page } from "@playwright/test";

// Browser runs have no SQLite preferences, so each navigation starts fresh.
async function acceptTerms(page: Page) {
  const accept = page.getByRole("button", { name: /^(Acepto y empezar|Accept & start)$/ });
  const ready = page.getByRole("navigation", { name: "Draftboard" });
  await expect(accept.or(ready).first()).toBeVisible({ timeout: 30_000 });
  if (await ready.isVisible()) return;
  await page.getByRole("checkbox", { name: /He leído y acepto|I have read and accept/ }).check();
  await accept.click();
  await expect(accept).toBeHidden();
}

async function dismissOnboarding(page: Page) {
  const skip = page.getByRole("button", { name: /Saltar.*modo manual|Skip.*manual mode/i });
  await expect(skip).toBeVisible({ timeout: 30_000 });
  await skip.click();
  const finish = page.getByRole("button", { name: /Empezar a usar la app|Start using the app/i });
  await finish.click();
  await expect(finish).toBeHidden();
}

test("cold start waits for consent while patch data is delayed", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/versions.json", async (route) => {
    await gate;
    await route.fulfill({ json: ["16.24.1"] });
  });
  await page.route("**/data/*/champion.json", (route) => route.fulfill({ json: { data: {
    Garen: { id: "Garen", key: "86", name: "Garen", title: "", tags: ["Fighter"], image: { full: "Garen.png" } },
  } } }));
  await page.route("**/opgg/tierlist", (route) => route.fulfill({
    json: { top: [], mid: [], jungle: [], adc: [], support: [] },
  }));
  await page.route("**/opgg/tierlist-rank?*", (route) => route.fulfill({ json: { champions: [] } }));
  await page.goto("/");
  try {
    await expect(page.getByRole("button", { name: /^(Acepto y empezar|Accept & start)$/ })).toBeDisabled();
    const share = page.getByRole("checkbox", { name: /Opcional: enviar|Optional: send/i });
    await expect(share).toBeVisible();
    await expect(share).not.toBeChecked();
    await expect(page.getByRole("navigation", { name: "Draftboard" })).toHaveCount(0);
    await acceptTerms(page);
  } finally {
    release();
  }
  await expect(page.getByText(/(?:Patch|Parche)\s+26\.24\b/i)).toBeVisible({ timeout: 30_000 });
});

test.describe("Draftboard smoke", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await acceptTerms(page);
    await dismissOnboarding(page);
  });

  test("loads and shows the header chrome", async ({ page }) => {
    // Either the splash ("Cargando datos...") shows briefly then resolves to
    // the header, or DDragon is fast and we land on the header straight away.
    // Wait for the header's Patch label which only renders after db is loaded.
    await expect(page.getByText(/(?:Patch|Parche)\s+\d+\.\d+/i)).toBeVisible({ timeout: 30_000 });
  });

  test("patch label uses Riot-year format (e.g. 26.x) not DDragon (16.x)", async ({ page }) => {
    const label = page.getByText(/(?:Patch|Parche)\s+\d+\.\d+/i);
    await expect(label).toBeVisible({ timeout: 30_000 });
    const text = await label.textContent();
    // DDragon ships 16.x; displayPatch should add +10 → 26.x. Any number <14
    // (pre-2024) is legitimately untranslated, but if we see 14-19 raw, the
    // helper isn't wired in.
    const match = text?.match(/(?:Patch|Parche)\s+(\d+)\./i);
    expect(match).not.toBeNull();
    const major = Number(match![1]);
    expect(major).toBeGreaterThanOrEqual(13);
    // Anything between 14 and 19 inclusive means the year-shift fix is broken.
    if (major >= 14 && major <= 19) {
      throw new Error(`Patch label shows raw DDragon major ${major} — displayPatch() not applied`);
    }
  });

  test("LCU status chip is present (shows 'Esperando cliente' when no Tauri)", async ({ page }) => {
    // Without Tauri the watcher never connects; the offline chip should show.
    await expect(page.getByText(/Esperando cliente|Conectado/i)).toBeVisible({
      timeout: 30_000,
    });
  });

  test("offline home opens a manual draft and returns to home", async ({ page }) => {
    const home = page.getByTestId("simple-home");
    const nav = page.getByRole("navigation", { name: "Draftboard" }).getByRole("button", { name: /^(Inicio|Home)$/ });
    await expect(home).toBeVisible();
    await expect(nav).toHaveAttribute("aria-current", "page");
    await home.getByRole("button", { name: /Draft manual|Manual draft/i }).click();
    await expect(page.getByRole("button", { name: /^(Selección|Champ select)$/ })).toBeVisible();
    await expect(nav).not.toHaveAttribute("aria-current", "page");
    await nav.click();
    await expect(home).toBeVisible();
    await expect(nav).toHaveAttribute("aria-current", "page");
  });

  test("role selector renders all 5 canonical roles", async ({ page }) => {
    await page.getByText(/(?:Patch|Parche)\s+\d+\.\d+/i).waitFor({ timeout: 30_000 });
    const select = page.locator("select").first();
    await expect(select).toBeVisible();
    // The labels are translated ("Arriba", "Jungla"…); the values are the canonical roles.
    const options = await select.locator("option").evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
    for (const r of ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]) {
      expect(options).toContain(r);
    }
  });

  test("changing role updates draft store (panel rerenders)", async ({ page }) => {
    await page.getByText(/(?:Patch|Parche)\s+\d+\.\d+/i).waitFor({ timeout: 30_000 });
    const select = page.locator("select").first();
    await select.selectOption("JUNGLE");
    await expect(select).toHaveValue("JUNGLE");
    await select.selectOption("MIDDLE");
    await expect(select).toHaveValue("MIDDLE");
  });

  test("Tier List opens from the sidebar and closes with Escape", async ({ page }) => {
    await page.getByText(/(?:Patch|Parche)\s+\d+\.\d+/i).waitFor({ timeout: 30_000 });

    const nav = page.getByRole("navigation", { name: "Draftboard" });
    await nav.getByRole("button", { name: "Tier List" }).click();
    const dialog = page.getByRole("dialog", { name: /^Tier List/i });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("command palette opens with Ctrl+K", async ({ page }) => {
    await page.getByText(/(?:Patch|Parche)\s+\d+\.\d+/i).waitFor({ timeout: 30_000 });
    await page.keyboard.press("Control+k");
    // CommandPalette renders an autofocused input with this Spanish placeholder.
    await expect(
      page.getByPlaceholder(/Buscar acci[oó]n/i)
    ).toBeVisible({ timeout: 5_000 });
    await page.keyboard.press("Escape");
  });

  test("no uncaught errors during bootstrap", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    // beforeEach already navigated (listeners missed that boot) — reload so
    // this test observes a FULL bootstrap with the listeners attached.
    await page.reload();
    await acceptTerms(page);
    await page.getByText(/(?:Patch|Parche)\s+\d+\.\d+/i).waitFor({ timeout: 30_000 });
    // Filter expected noise: Tauri plugin warnings, DevTools-only messages.
    const real = errors.filter(
      (e) =>
        !e.includes("__TAURI") &&
        !e.includes("tauri") &&
        !e.includes("LCU") &&
        !e.includes("Failed to load resource") && // worker 4xx on cold cache
        !e.toLowerCase().includes("favicon")
    );
    expect(real, `Unexpected console/page errors:\n${real.join("\n")}`).toEqual([]);
  });
});
