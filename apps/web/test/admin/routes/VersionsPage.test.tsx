import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessionProvider } from "../../../src/admin/session/AdminSessionContext";
import { VersionsPage } from "../../../src/admin/routes/VersionsPage";

const api = vi.hoisted(() => ({
  fetchAdminMe: vi.fn(),
  fetchConfigVersions: vi.fn(),
  captureConfigVersion: vi.fn(),
  diffConfigVersions: vi.fn(),
  restoreConfigVersion: vi.fn(),
}));
vi.mock("../../../src/admin/api", () => api);

const V1 = { id: "v1", kind: "agent_prompt" as const, externalId: "agent_shop", versionLabel: "v1", capturedAt: "2026-09-20T10:00:00.000Z", note: null, capturedByRole: "owner" as const };
const V2 = { id: "v2", kind: "agent_prompt" as const, externalId: "agent_shop", versionLabel: "v2", capturedAt: "2026-09-23T10:00:00.000Z", note: "vor Anpassung", capturedByRole: "agent" as const };

function renderPage() {
  return render(
    <AdminSessionProvider>
      <VersionsPage />
    </AdminSessionProvider>,
  );
}

describe("VersionsPage (Auftrag E7-04 §5): Erfassen, Vergleichen, Rückführung hinter zweistufiger Bestätigung", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchAdminMe.mockResolvedValue({ username: "inhaber", role: "owner" });
    api.fetchConfigVersions.mockResolvedValue({ items: [V1, V2] });
  });

  it("captures a new version for the selected kind/externalId", async () => {
    api.captureConfigVersion.mockResolvedValue({ ok: true, id: "v3", versionLabel: "v3" });
    renderPage();
    await screen.findByText("v1");

    fireEvent.change(screen.getByLabelText("Externe ID (Agent- bzw. Workflow-ID)"), { target: { value: "agent_shop" } });
    fireEvent.click(screen.getByRole("button", { name: "Erfassen" }));

    await screen.findByText("Als v3 gespeichert.");
    expect(api.captureConfigVersion).toHaveBeenCalledWith({ kind: "agent_prompt", externalId: "agent_shop", note: undefined });
  });

  it("shows a validation error when externalId is empty", async () => {
    renderPage();
    await screen.findByText("v1");
    fireEvent.click(screen.getByRole("button", { name: "Erfassen" }));
    expect(await screen.findByText("Externe ID erforderlich.")).toBeInTheDocument();
    expect(api.captureConfigVersion).not.toHaveBeenCalled();
  });

  it("computes and shows a diff between two selected versions", async () => {
    api.diffConfigVersions.mockResolvedValue({
      from: V1,
      to: V2,
      diff: [{ path: "conversation_config.agent.prompt.prompt", before: "Alter Prompt", after: "Neuer Prompt" }],
    });
    renderPage();
    await screen.findByText("v1");

    fireEvent.change(screen.getByLabelText("Von"), { target: { value: "v1" } });
    fireEvent.change(screen.getByLabelText("Nach"), { target: { value: "v2" } });
    fireEvent.click(screen.getByRole("button", { name: "Vergleichen" }));

    await screen.findByText("conversation_config.agent.prompt.prompt");
    expect(screen.getByText("Alter Prompt")).toBeInTheDocument();
    expect(screen.getByText("Neuer Prompt")).toBeInTheDocument();
    expect(api.diffConfigVersions).toHaveBeenCalledWith("v1", "v2");
  });

  it("restore stays behind a two-step confirmation (switch + typed word) and requires a reason", async () => {
    api.restoreConfigVersion.mockResolvedValue({ ok: true, preRestoreVersionId: "v4", restoredFromVersionId: "v1" });
    renderPage();
    await screen.findByText("v1");

    fireEvent.change(screen.getByLabelText("Zurückzuführende Version"), { target: { value: "v1" } });
    const restoreSection = screen.getByText("Rückführung").closest("section") as HTMLElement;
    const restoreButton = within(restoreSection).getByRole("button", { name: "Jetzt zurückführen" });
    expect(restoreButton).toBeDisabled();

    fireEvent.click(within(restoreSection).getByRole("checkbox", { name: "Ich verstehe die Folgen" }));
    expect(restoreButton).toBeDisabled();
    fireEvent.change(within(restoreSection).getByLabelText('Zur Bestätigung „WIEDERHERSTELLEN“ eingeben'), { target: { value: "WIEDERHERSTELLEN" } });
    expect(restoreButton).toBeEnabled();

    fireEvent.click(restoreButton);
    expect(await screen.findByText("Begründung muss mindestens 5 Zeichen haben.")).toBeInTheDocument();
    expect(api.restoreConfigVersion).not.toHaveBeenCalled();

    fireEvent.change(within(restoreSection).getByLabelText("Begründung"), { target: { value: "Geprüfter Stand vom 20.09." } });
    fireEvent.click(restoreButton);

    await screen.findByText(/Zurückgeführt auf Version v1/);
    expect(api.restoreConfigVersion).toHaveBeenCalledWith("v1", "Geprüfter Stand vom 20.09.");
  });
});
