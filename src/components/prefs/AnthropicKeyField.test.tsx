import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_PREFS, usePrefsStore } from "../../state/prefsStore";
import { AnthropicKeyField } from "./AnthropicKeyField";

const KEY = "canario-gemini-0000";
const set = vi.fn();
beforeEach(() => {
  set.mockReset().mockResolvedValue(undefined);
  usePrefsStore.setState({ prefs: { ...DEFAULT_PREFS, aiProvider: "gemini" }, set });
});
const type = (v: string) => fireEvent.change(screen.getByPlaceholderText("AIza..."), { target: { value: v } });

it("says when the key could not be saved, without showing it, and stops once it is", async () => {
  render(<AnthropicKeyField />);
  set.mockRejectedValueOnce(new Error(`cannot store ${KEY}`));
  type(KEY);
  expect(await screen.findByRole("alert")).toHaveTextContent("cannot store ***");
  expect(document.body.innerHTML).not.toContain(KEY);
  type(KEY + "1");
  await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(set).toHaveBeenLastCalledWith("geminiApiKey", KEY + "1");
});
