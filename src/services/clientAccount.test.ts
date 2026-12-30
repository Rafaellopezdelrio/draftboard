// Someone else logs in and out while the client is being read (A→B→A): the name
// is the same before and after, so only the client's session tells it.
import { beforeEach, describe, expect, it, vi } from "vitest";

const me = vi.hoisted(() => vi.fn());
vi.mock("./lcuService", () => ({ getCurrentSummoner: me }));

import { fromMyClient } from "./clientAccount";

const saved = { puuid: "riot-A", riotIdName: "A", riotIdTag: "QA" };
const A = (session?: number) => ({ puuid: "client-A", gameName: "A", tagLine: "QA", ...(session === undefined ? {} : { session }) });
const read = vi.fn(async () => "of whoever is there");

beforeEach(() => {
  me.mockReset();
  read.mockClear();
});

describe("fromMyClient — whose answer it is", () => {
  it("the same session all along: it counts", async () => {
    me.mockResolvedValue(A(4));
    expect(await fromMyClient(saved, read)).toBe("of whoever is there");
  });

  it("A→B→A while it was being read: thrown away, though the name is the same", async () => {
    me.mockResolvedValueOnce(A(4)).mockResolvedValueOnce(A(6));
    expect(await fromMyClient(saved, read)).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("a late answer of an earlier session never beats the one of now", async () => {
    let late!: (v: string) => void;
    me.mockResolvedValueOnce(A(4)).mockResolvedValue(A(6));
    const old = fromMyClient(saved, () => new Promise<string>((r) => (late = r)));
    await vi.waitFor(() => expect(late).toBeTypeOf("function"));
    const now = await fromMyClient(saved, async () => "of now");
    late("of before");
    expect(await old).toBeNull();
    expect(now).toBe("of now");
  });

  it("a session known only before or only after isn't the same one", async () => {
    me.mockResolvedValueOnce(A()).mockResolvedValueOnce(A(4));
    expect(await fromMyClient(saved, read)).toBeNull();
  });

  it("a client that doesn't say its session is checked by name, as before", async () => {
    me.mockResolvedValue(A());
    expect(await fromMyClient(saved, read)).toBe("of whoever is there");
    me.mockResolvedValueOnce(A()).mockResolvedValueOnce({ ...A(), gameName: "B" });
    expect(await fromMyClient(saved, read)).toBeNull();
  });
});
