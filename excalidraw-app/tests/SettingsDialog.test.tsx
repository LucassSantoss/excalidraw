import { act, fireEvent, render, screen } from "@testing-library/react";

import {
  getDefaultNavigationShortcut,
  getNavigationShortcut,
  listenToSideMouseButtonsFromApp,
  resetNavigationShortcutCache,
} from "../notes/navigationShortcuts";
import {
  getSearchShortcut,
  isRecordingShortcut,
  resetSearchShortcutCache,
} from "../notes/searchShortcut";
import {
  getDailyTemplateId,
  resetDailyTemplateSetting,
} from "../notes/noteTemplates";
import { SettingsDialog } from "../notes/SettingsDialog";
import { resetAppThemeCache, useHandleAppTheme } from "../useHandleAppTheme";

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
  localStorage.clear();
  resetSearchShortcutCache();
  resetNavigationShortcutCache();
  resetAppThemeCache();
  resetDailyTemplateSetting();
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

describe("SettingsDialog: the search shortcut", () => {
  const recorder = () =>
    screen.getByRole("button", { name: /Atalho da busca|Pressione/ });

  it("shows the current shortcut (Ctrl+O by default, outside macOS)", () => {
    renderDialog();
    expect(recorder()).toHaveTextContent("Ctrl+O");
    expect(
      screen.getByRole("button", { name: "Voltar ao padrão (Ctrl+O)" }),
    ).toBeDisabled();
  });

  it("records a new shortcut from the keys pressed", () => {
    renderDialog();
    fireEvent.click(recorder());
    expect(recorder()).toHaveTextContent("Pressione o atalho…");

    // the modifier first, shown while held
    fireEvent.keyDown(recorder(), {
      key: "Control",
      code: "ControlLeft",
      ctrlKey: true,
    });
    expect(recorder()).toHaveTextContent("Ctrl");
    fireEvent.keyDown(recorder(), { key: "p", code: "KeyP", ctrlKey: true });

    expect(recorder()).toHaveTextContent("Ctrl+P");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Atalho salvo: Ctrl+P.",
    );
    expect(getSearchShortcut()).toMatchObject({ code: "KeyP", ctrl: true });
    expect(
      screen.getByRole("button", { name: "Voltar ao padrão (Ctrl+O)" }),
    ).toBeEnabled();
  });

  it("warns when taking an editor shortcut over", () => {
    renderDialog();
    fireEvent.click(recorder());
    fireEvent.keyDown(recorder(), { key: "f", code: "KeyF", ctrlKey: true });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Atalho salvo: Ctrl+F. No editor, Ctrl+F era buscar no desenho",
    );
    expect(getSearchShortcut()).toMatchObject({ code: "KeyF" });
  });

  it("refuses a reserved shortcut or a key alone, keeping the current one", () => {
    renderDialog();
    fireEvent.click(recorder());
    fireEvent.keyDown(recorder(), { key: "w", code: "KeyW", ctrlKey: true });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Ctrl+W já é usado para fechar a janela",
    );
    expect(recorder()).toHaveTextContent("Ctrl+O");

    fireEvent.click(recorder());
    fireEvent.keyDown(recorder(), { key: "p", code: "KeyP" });
    expect(screen.getByRole("status")).toHaveTextContent("para não atrapalhar");
    expect(getSearchShortcut()).toMatchObject({ code: "KeyO" });
  });

  it("cancels with Escape, without closing the dialog", () => {
    const { onClose } = renderDialog();
    fireEvent.click(recorder());
    const escape = fireEvent.keyDown(recorder(), {
      key: "Escape",
      code: "Escape",
    });

    // the default (the dialog's cancel) is prevented
    expect(escape).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(recorder()).toHaveTextContent("Ctrl+O");
    expect(getSearchShortcut()).toMatchObject({ code: "KeyO" });
  });

  it("goes back to the default", () => {
    renderDialog();
    fireEvent.click(recorder());
    fireEvent.keyDown(recorder(), { key: "k", code: "KeyK", altKey: true });
    expect(recorder()).toHaveTextContent("Alt+K");

    fireEvent.click(
      screen.getByRole("button", { name: "Voltar ao padrão (Ctrl+O)" }),
    );

    expect(recorder()).toHaveTextContent("Ctrl+O");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Atalho restaurado: Ctrl+O.",
    );
  });
});

describe("SettingsDialog: going back and forward", () => {
  const recorder = (name: "voltar" | "avançar") =>
    screen.getByRole("button", {
      name: new RegExp(`^(Atalho|Pressione o novo atalho) de ${name}`),
    });
  const sideButton = (button: 3 | 4) => {
    fireEvent.mouseDown(window, { button });
    fireEvent.mouseUp(window, { button });
  };

  it("uses Ctrl+Alt+[ and Ctrl+Alt+] by default (⇧⌘[ and ⇧⌘] on the Mac)", () => {
    renderDialog();
    expect(recorder("voltar")).toHaveTextContent("Ctrl+Alt+[");
    expect(recorder("avançar")).toHaveTextContent("Ctrl+Alt+]");
    expect(
      screen.getByRole("button", {
        name: "Voltar ao padrão do atalho de voltar (Ctrl+Alt+[)",
      }),
    ).toBeDisabled();
  });

  it("records keys instead", () => {
    renderDialog();
    fireEvent.click(recorder("voltar"));
    expect(isRecordingShortcut()).toBe(true);
    fireEvent.keyDown(recorder("voltar"), {
      key: "ArrowLeft",
      code: "ArrowLeft",
      altKey: true,
    });

    expect(isRecordingShortcut()).toBe(false);
    expect(recorder("voltar")).toHaveTextContent("Alt+←");
    expect(getNavigationShortcut("back")).toMatchObject({
      code: "ArrowLeft",
      alt: true,
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Atalho de voltar salvo: Alt+←. No editor, Alt+← era andar pelo fluxograma",
    );
  });

  it("records a side button of the mouse", () => {
    renderDialog();
    fireEvent.click(recorder("voltar"));
    sideButton(3);

    expect(recorder("voltar")).toHaveTextContent("Mouse: voltar");
    expect(getNavigationShortcut("back")).toEqual({ mouseButton: 3 });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Atalho de voltar salvo: Mouse: voltar.",
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Voltar ao padrão do atalho de voltar (Ctrl+Alt+[)",
      }),
    );
    expect(recorder("voltar")).toHaveTextContent("Ctrl+Alt+[");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Atalho de voltar restaurado: Ctrl+Alt+[.",
    );
  });

  it("records the side button sent by the Mac app (a mouse app's swipe)", () => {
    const stopListening = listenToSideMouseButtonsFromApp();
    renderDialog();
    fireEvent.click(recorder("voltar"));
    act(() => window.excalidrawNotesSideButton?.(3));

    expect(isRecordingShortcut()).toBe(false);
    expect(recorder("voltar")).toHaveTextContent("Mouse: voltar");
    expect(getNavigationShortcut("back")).toEqual({ mouseButton: 3 });

    // not recording: nothing changes
    act(() => window.excalidrawNotesSideButton?.(4));
    expect(getNavigationShortcut("forward")).toEqual(
      getDefaultNavigationShortcut("forward"),
    );
    stopListening();
    expect(window.excalidrawNotesSideButton).toBeUndefined();
  });

  it("records the side button from the Back and Forward keys too", () => {
    renderDialog();
    fireEvent.click(recorder("avançar"));
    fireEvent.keyDown(recorder("avançar"), {
      key: "BrowserForward",
      code: "BrowserForward",
    });

    expect(isRecordingShortcut()).toBe(false);
    expect(recorder("avançar")).toHaveTextContent("Mouse: avançar");
    expect(getNavigationShortcut("forward")).toEqual({ mouseButton: 4 });
  });

  it("swaps the two when one takes the other's shortcut", () => {
    renderDialog();
    fireEvent.click(recorder("voltar"));
    fireEvent.keyDown(recorder("voltar"), {
      key: "]",
      code: "BracketRight",
      ctrlKey: true,
      altKey: true,
    });

    expect(recorder("voltar")).toHaveTextContent("Ctrl+Alt+]");
    expect(recorder("avançar")).toHaveTextContent("Ctrl+Alt+[");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Atalho de voltar salvo: Ctrl+Alt+]. Avançar ficou com Ctrl+Alt+[.",
    );

    // back to the default swaps them back
    fireEvent.click(
      screen.getByRole("button", {
        name: "Voltar ao padrão do atalho de voltar (Ctrl+Alt+[)",
      }),
    );
    expect(recorder("voltar")).toHaveTextContent("Ctrl+Alt+[");
    expect(recorder("avançar")).toHaveTextContent("Ctrl+Alt+]");
  });

  it("doesn't take the search shortcut, nor the mouse for the search", () => {
    renderDialog();
    fireEvent.click(recorder("avançar"));
    fireEvent.keyDown(recorder("avançar"), {
      key: "o",
      code: "KeyO",
      ctrlKey: true,
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Ctrl+O já é o atalho de abrir a busca",
    );
    expect(recorder("avançar")).toHaveTextContent("Ctrl+Alt+]");

    fireEvent.click(screen.getByRole("button", { name: /Atalho da busca/ }));
    sideButton(3);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Este atalho só pode ser do teclado.",
    );
    expect(getSearchShortcut()).toMatchObject({ code: "KeyO" });
  });
});

describe("SettingsDialog: the theme", () => {
  // what the gallery, the search and the editor read
  const ThemeProbe = () => {
    const { editorTheme } = useHandleAppTheme();
    return <output data-testid="theme">{editorTheme}</output>;
  };

  it("starts light, and switches every screen at once", () => {
    render(
      <>
        <ThemeProbe />
        <SettingsDialog onClose={vi.fn()} onImported={vi.fn()} />
      </>,
    );
    expect(screen.getByRole("radio", { name: /Claro/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByTestId("theme")).toHaveTextContent("light");

    fireEvent.click(screen.getByRole("radio", { name: /Escuro/ }));

    expect(screen.getByRole("radio", { name: /Escuro/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(localStorage.getItem("excalidraw-theme")).toBe("dark");
  });

  it("follows the system when asked", () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: query === "(prefers-color-scheme: dark)",
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        } as unknown as MediaQueryList),
    );
    render(
      <>
        <ThemeProbe />
        <SettingsDialog onClose={vi.fn()} onImported={vi.fn()} />
      </>,
    );

    fireEvent.click(screen.getByRole("radio", { name: /Sistema/ }));

    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(localStorage.getItem("excalidraw-theme")).toBe("system");
    expect(
      screen.getByText(/Segue o modo claro ou escuro do sistema/),
    ).toBeInTheDocument();
  });

  it("follows a change made in another window", () => {
    render(<ThemeProbe />);

    act(() => {
      localStorage.setItem("excalidraw-theme", "dark");
      window.dispatchEvent(
        new StorageEvent("storage", { key: "excalidraw-theme" }),
      );
    });

    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
  });
});

describe("SettingsDialog: the daily note's template", () => {
  const template = (id: string, title: string) => ({
    id,
    title,
    folderId: "t",
    isDaily: false,
    isFavorite: false,
    createdAt: 0,
    updatedAt: 0,
    hasThumbnail: false,
    needsThumbnail: false,
    thumbnailVersion: 0,
  });

  it("chooses the template the daily notes start from", () => {
    render(
      <SettingsDialog
        templates={[template("a", "Reunião"), template("b", "Diário")]}
        onClose={vi.fn()}
        onImported={vi.fn()}
      />,
    );
    const select = screen.getByRole("combobox", { name: /Modelo/ });
    expect(select).toHaveValue("");

    fireEvent.change(select, { target: { value: "b" } });
    expect(getDailyTemplateId()).toBe("b");
    expect(select).toHaveValue("b");

    fireEvent.change(select, { target: { value: "" } });
    expect(getDailyTemplateId()).toBe(null);
  });

  it("shows a deleted template as none, and how to make one", () => {
    localStorage.setItem("excalidraw-notes-daily-template", '"gone"');
    render(<SettingsDialog onClose={vi.fn()} onImported={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: /Modelo/ })).toHaveValue("");
    expect(screen.getByText(/Você ainda não tem modelos/)).toBeInTheDocument();
  });
});
