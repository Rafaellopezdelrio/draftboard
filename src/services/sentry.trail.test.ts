// What an error report really carries, with the real SDK: only the network is
// fake. "No names, no champions" is what the app tells the player.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const net = vi.hoisted(() => ({ sendReport: vi.fn(), httpFetch: vi.fn() }));
vi.mock("./reports", () => ({ sendReport: net.sendReport, trackUsage: vi.fn() }));
vi.mock("./httpClient", () => ({ httpFetch: net.httpFetch }));

import { addBreadcrumb, captureException, initSentry, shutdownSentry } from "./sentry";
import { fetchProxyJson } from "./proxyFetch";
import { trackNavigation } from "./breadcrumbs";

const SERVER = "https://draftboard.example.workers.dev";

beforeEach(() => {
  net.sendReport.mockReset().mockResolvedValue(undefined);
  net.httpFetch.mockReset().mockImplementation(async () => new Response("{}", { status: 200 }));
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  initSentry();
});

afterEach(async () => {
  await shutdownSentry();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("an error report", () => {
  it("says where the app was, without the players or champions it was asking about", async () => {
    trackNavigation("CoachView", "open");
    await fetchProxyJson(`${SERVER}/opgg/summoner?name=Jugador%20Uno&tag=EUW&region=euw`);
    await fetchProxyJson(`${SERVER}/opgg/build?champion=AHRI`);
    console.warn("[scout] no data for", "Jugador Uno");
    addBreadcrumb({ category: "toast", message: "Jugador Uno no encontrado" });
    const card = document.createElement("button");
    card.setAttribute("aria-label", "Ficha de Jugador Uno");
    document.body.append(card);
    card.click();
    captureException(
      new Error("Riot API 500: https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/Jugador%20Uno/EUW")
    );
    await vi.waitFor(() => expect(net.sendReport).toHaveBeenCalledTimes(1));

    const [kind, message, details] = net.sendReport.mock.calls[0] as [string, string, string];
    expect(kind).toBe("error");
    expect(message).toBe("Error: Riot API 500: https://europe.api.riotgames.com");
    expect(message + details).not.toMatch(/Jugador|AHRI/i);
    const { crumbs } = JSON.parse(details) as { crumbs: string[] };
    expect(crumbs).toContain("navigation open CoachView");
    expect(crumbs).toContain("fetch OK draftboard.example.workers.dev/opgg/summoner");
  });

  it("drops the Windows user name from a path in the message", async () => {
    captureException(new Error("can't read C:\\Users\\someone\\AppData\\x.db"));
    await vi.waitFor(() => expect(net.sendReport).toHaveBeenCalledTimes(1));
    expect(net.sendReport.mock.calls[0][1]).toBe("Error: can't read C:\\Users\\***\\AppData\\x.db");
  });
});
