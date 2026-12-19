import { newElement, newTextElement } from "@excalidraw/element";

import type { ExcalidrawTextElement } from "@excalidraw/element/types";

import {
  DAILY_TEMPLATE_STORAGE_KEY,
  fillTemplateElements,
  formatTemplateDate,
  getDailyTemplateId,
  getOrCreateDailyNote,
  getTemplates,
  getTitleFromTemplate,
  replaceTemplateDates,
  resetDailyTemplateSetting,
  setDailyTemplateId,
} from "../notes/noteTemplates";

import type { Folder, NoteSummary } from "../notes/notesApi";

const DAY = new Date(2026, 11, 19);

const summary = (overrides: Partial<NoteSummary>): NoteSummary => ({
  id: "n",
  title: "",
  folderId: null,
  isDaily: false,
  isFavorite: false,
  createdAt: 0,
  updatedAt: 0,
  hasThumbnail: false,
  needsThumbnail: false,
  thumbnailVersion: 0,
  ...overrides,
});

const folder = (overrides: Partial<Folder>): Folder => ({
  id: "f",
  name: "Pasta",
  kind: null,
  parentId: null,
  createdAt: 0,
  noteCount: 0,
  ...overrides,
});

describe("note templates", () => {
  it("formats the date like 19/12/2026", () => {
    expect(formatTemplateDate(DAY)).toBe("19/12/2026");
  });

  it("names the new note after the template, with the date", () => {
    expect(getTitleFromTemplate("Reunião", DAY)).toBe("Reunião — 19/12/2026");
    expect(getTitleFromTemplate("Aula {data}", DAY)).toBe("Aula 19/12/2026");
    expect(getTitleFromTemplate("  ", DAY)).toBe("19/12/2026");
  });

  it("lists the notes of the templates folder only", () => {
    const folders = [
      folder({ id: "t", name: "Modelos", kind: "templates" }),
      folder({ id: "d", name: "Notas Diárias", kind: "daily" }),
    ];
    const notes = [
      summary({ id: "a", folderId: "t" }),
      summary({ id: "b", folderId: null }),
      summary({ id: "c", folderId: "d", isDaily: true }),
      summary({ id: "e", folderId: "t" }),
    ];
    expect(getTemplates(notes, folders).map((note) => note.id)).toEqual([
      "a",
      "e",
    ]);
    expect(getTemplates(notes, [])).toEqual([]);
  });

  it("replaces {data} in texts, and only there", () => {
    const title = newTextElement({ x: 0, y: 0, text: "Reunião — {data}" });
    const other = newTextElement({ x: 0, y: 40, text: "Pauta" });
    const box = newElement({
      type: "rectangle",
      x: 0,
      y: 80,
      width: 10,
      height: 10,
    });
    const { elements, changedIds } = replaceTemplateDates(
      [title, other, box],
      DAY,
    );
    expect([...changedIds]).toEqual([title.id]);
    expect((elements[0] as ExcalidrawTextElement).text).toBe(
      "Reunião — 19/12/2026",
    );
    expect((elements[0] as ExcalidrawTextElement).originalText).toBe(
      "Reunião — 19/12/2026",
    );
    expect(elements[1]).toBe(other);
    expect(elements[2]).toBe(box);
  });

  it("measures the replaced texts again, so the date isn't cut", async () => {
    const title = newTextElement({ x: 0, y: 0, text: "Dia {data}" });
    const [filled] = (await fillTemplateElements(
      [title],
      DAY,
    )) as ExcalidrawTextElement[];
    expect(filled.text).toBe("Dia 19/12/2026");
    expect(filled.width).toBeGreaterThan(title.width);
    expect(filled.id).toBe(title.id);
  });
});

describe("the daily note's template", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  beforeEach(() => {
    localStorage.clear();
    resetDailyTemplateSetting();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is kept per computer, none by default", () => {
    expect(getDailyTemplateId()).toBe(null);
    setDailyTemplateId("t1");
    expect(getDailyTemplateId()).toBe("t1");
    expect(localStorage.getItem(DAILY_TEMPLATE_STORAGE_KEY)).toBe('"t1"');
    setDailyTemplateId(null);
    expect(getDailyTemplateId()).toBe(null);
  });

  it("fills a new daily note from the template", async () => {
    setDailyTemplateId("t1");
    const created = summary({ id: "day", isDaily: true });
    const template = {
      ...summary({ id: "t1", title: "Diário" }),
      elements: [newTextElement({ x: 0, y: 0, text: "Hoje: {data}" })],
      appState: {
        viewBackgroundColor: "#fff9db",
        activeTool: { type: "rectangle" },
        selectedElementIds: { x: true },
      },
      files: {},
    };
    fetchMock
      .mockResolvedValueOnce(json(null)) // GET /notes/daily
      .mockResolvedValueOnce(json(created)) // POST /notes/daily
      .mockResolvedValueOnce(json(template)) // GET /notes/t1
      .mockResolvedValueOnce(json({ ...created, needsThumbnail: true }));

    const note = await getOrCreateDailyNote(DAY);

    expect(note.needsThumbnail).toBe(true);
    const [url, init] = fetchMock.mock.calls[3];
    expect(url).toBe("/api/notes/day");
    expect(init.method).toBe("PUT");
    const body = JSON.parse(init.body);
    expect(body.elements[0].text).toBe("Hoje: 19/12/2026");
    expect(body.appState).toEqual({ viewBackgroundColor: "#fff9db" });
  });

  it("never changes an existing daily note", async () => {
    setDailyTemplateId("t1");
    const existing = summary({ id: "day", isDaily: true, hasThumbnail: true });
    fetchMock.mockResolvedValueOnce(json(existing));

    expect(await getOrCreateDailyNote(DAY)).toEqual(existing);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("starts empty when the template was deleted", async () => {
    setDailyTemplateId("gone");
    const created = summary({ id: "day", isDaily: true });
    fetchMock
      .mockResolvedValueOnce(json(null))
      .mockResolvedValueOnce(json(created))
      .mockResolvedValueOnce(json({ error: "note not found" }, 404));
    vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await getOrCreateDailyNote(DAY)).toEqual(created);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
