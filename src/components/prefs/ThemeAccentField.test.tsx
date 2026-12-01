import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ThemeAccentField } from "./ThemeAccentField";
import { usePrefsStore, DEFAULT_PREFS } from "../../state/prefsStore";

const set = vi.fn(async (key: string, value: unknown) => {
  usePrefsStore.setState((s) => ({ prefs: { ...s.prefs, [key]: value } }));
});

describe("ThemeAccentField", () => {
  beforeEach(() => {
    set.mockClear();
    usePrefsStore.setState({ prefs: { ...DEFAULT_PREFS }, set } as never);
  });

  const box = () => screen.getByRole("textbox", { name: "Código de color HTML" });

  it("applies a full HTML colour code as soon as it is typed", () => {
    render(<ThemeAccentField />);
    fireEvent.change(box(), { target: { value: "#FF6B8A" } });
    expect(set).toHaveBeenCalledWith("accentTheme", "#ff6b8a");
    expect(box()).toHaveValue("#ff6b8a");
  });

  it("says when the code is not a colour and keeps the saved one", () => {
    render(<ThemeAccentField />);
    fireEvent.change(box(), { target: { value: "#zz" } });
    expect(screen.getByText(/no es un color/)).toBeInTheDocument();
    fireEvent.blur(box());
    expect(set).not.toHaveBeenCalled();
    expect(box()).toHaveValue("#7b6dff");
  });

  it("goes back to violet with its button", () => {
    usePrefsStore.setState({ prefs: { ...DEFAULT_PREFS, accentTheme: "sapphire" } });
    render(<ThemeAccentField />);
    expect(box()).toHaveValue("#4dabf7");
    fireEvent.click(screen.getByRole("button", { name: "Volver al violeta" }));
    expect(set).toHaveBeenCalledWith("accentTheme", "#7b6dff");
  });
});
