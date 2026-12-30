import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PanelBoundary } from "./PanelBoundary";

afterEach(() => vi.restoreAllMocks());

describe("PanelBoundary", () => {
  it("one broken panel leaves the rest on screen, in the app's language, and can be tried again", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = true;
    const Panel = () => {
      if (broken) throw new TypeError("r is not iterable");
      return <p>panel sano</p>;
    };
    render(
      <>
        <p>resto de la app</p>
        <PanelBoundary name="SimpleHomeView">
          <Panel />
        </PanelBoundary>
      </>,
    );
    expect(screen.getByText("resto de la app")).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("El resto de la app sigue funcionando.");
    expect(alert).not.toHaveTextContent(/crash|iterable|SimpleHomeView/);
    broken = false;
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("panel sano")).toBeInTheDocument();
  });
});
