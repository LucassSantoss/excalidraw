import { act, fireEvent, render, screen } from "@testing-library/react";

import { SettingsDialog } from "../notes/SettingsDialog";

/**
 * The settings dialog of the gallery: exporting and importing the notes
 * database, against a mocked notes API (`notesApi.test.ts` covers the API).
 */

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

let fetchMock: ReturnType<typeof vi.fn>;

beforeAll(() => {
  // not implemented by jsdom
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
});

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const renderDialog = () => {
  const onClose = vi.fn();
  const onImported = vi.fn();
  render(<SettingsDialog onClose={onClose} onImported={onImported} />);
  return { onClose, onImported };
};

const pickFile = async (name = "backup.db") => {
  const file = new File(["SQLite format 3\0..."], name);
  const input = document.querySelector("input[type=file]") as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
  return file;
};

describe("SettingsDialog", () => {
  it("downloads the database export", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(new Blob(["db"]), {
        status: 200,
        headers: {
          "Content-Disposition":
            'attachment; filename="excalidraw-notes_2026-12-02_10-00-00.db"',
        },
      }),
    );
    URL.createObjectURL = vi.fn(() => "blob:export");
    URL.revokeObjectURL = vi.fn();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("excalidraw-notes_2026-12-02_10-00-00.db");
        expect(this.href).toBe("blob:export");
      });
    renderDialog();

    await act(async () => {
      fireEvent.click(screen.getByText("Exportar notas"));
    });

    expect(fetchMock).toHaveBeenCalledWith("/api/database/export");
    expect(click).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toBe(
      "Backup gerado: excalidraw-notes_2026-12-02_10-00-00.db",
    );
  });

  it("imports a backup after confirming what it replaces", async () => {
    fetchMock
      .mockResolvedValueOnce(
        json(200, {
          imported: { noteCount: 40, folderCount: 5 },
          current: { noteCount: 1, folderCount: 0 },
        }),
      )
      .mockResolvedValueOnce(
        json(200, {
          imported: { noteCount: 40, folderCount: 5 },
          previous: { noteCount: 1, folderCount: 0 },
          backupFile: "/data/backups/notes-antes-da-importacao_x.db",
        }),
      );
    const { onImported } = renderDialog();

    const file = await pickFile("notas.db");
    // checked first, without changing anything
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/database/inspect",
      expect.objectContaining({ method: "POST", body: file }),
    );
    expect(document.querySelector("dialog")!.textContent).toContain(
      "O arquivo notas.db tem 40 notas e 5 pastas. Ele substitui tudo o que está neste computador: 1 nota.",
    );
    expect(onImported).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByText("Substituir notas"));
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/database/import",
      expect.objectContaining({ method: "POST", body: file }),
    );
    expect(onImported).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Backup importado")).toBeTruthy();
    expect(
      screen.getByText("/data/backups/notes-antes-da-importacao_x.db"),
    ).toBeTruthy();
  });

  it("cancelling the confirmation imports nothing", async () => {
    fetchMock.mockResolvedValueOnce(
      json(200, {
        imported: { noteCount: 2, folderCount: 1 },
        current: { noteCount: 3, folderCount: 0 },
      }),
    );
    const { onImported } = renderDialog();
    await pickFile();
    fireEvent.click(screen.getByText("Cancelar"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onImported).not.toHaveBeenCalled();
    expect(screen.getByText("Exportar notas")).toBeTruthy();
  });

  it("explains when the file isn't a backup", async () => {
    fetchMock.mockResolvedValueOnce(
      json(400, { error: "not a notes database" }),
    );
    const { onImported } = renderDialog();
    await pickFile("foto.png");
    expect(screen.getByRole("status").textContent).toBe(
      "Esse arquivo não é um backup do Excalidraw Notes (ou está corrompido). Nenhuma nota foi alterada.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onImported).not.toHaveBeenCalled();
  });
});
