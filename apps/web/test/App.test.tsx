import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { App } from "../src/App";

describe("App", () => {
  it("renders the home page heading by default", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Aus Gesprächen werden erledigte Aufgaben." }),
    ).toBeInTheDocument();
  });

  it("renders the ticket request step (Auftrag E6-02 §2) when navigating to /demo", async () => {
    render(
      <MemoryRouter initialEntries={["/demo"]}>
        <App />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Live-Demo" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "Zugang zur Demo" })).toBeInTheDocument();
    expect(screen.getByLabelText("E-Mail-Adresse")).toBeInTheDocument();
  });
});
