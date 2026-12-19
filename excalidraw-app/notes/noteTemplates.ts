import { Fonts, restoreElements } from "@excalidraw/excalidraw";
import { arrayToMap } from "@excalidraw/common";
import {
  getContainerElement,
  isTextElement,
  refreshTextDimensions,
} from "@excalidraw/element";
import { useSyncExternalStore } from "react";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import { getDailyNoteTitle, toISODate } from "./dailyNotes";
import { notesApi } from "./notesApi";
import { createStoredSetting } from "./searchShortcut";

import type { Folder, Note, NoteSummary } from "./notesApi";

/**
 * Note templates: notes in the app-managed "Modelos" folder, which a new note
 * can start from ("Nova nota ▾" in the gallery, and the daily note). The new
 * note gets a copy of the template's drawing, with `{data}` in its texts
 * replaced by the day's date.
 */

/** written in a template's texts (or its name), becomes the day's date */
export const TEMPLATE_DATE_PLACEHOLDER = "{data}";

const templateDateFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** e.g. "19/12/2026" */
export const formatTemplateDate = (date: Date) =>
  templateDateFormatter.format(date);

export const isTemplatesFolder = (folder: Pick<Folder, "kind"> | null) =>
  folder?.kind === "templates";

/** the templates ("Modelos" folder), most recently changed first */
export const getTemplates = (
  notes: readonly NoteSummary[],
  folders: readonly Folder[],
) => {
  const folder = folders.find(isTemplatesFolder);
  return folder ? notes.filter((note) => note.folderId === folder.id) : [];
};

/**
 * the title of a note made from a template: the template's name with `{data}`
 * replaced, or followed by the date, e.g. "Reunião — 19/12/2026"
 */
export const getTitleFromTemplate = (templateTitle: string, date: Date) => {
  const dateText = formatTemplateDate(date);
  const title = templateTitle.trim();
  if (title.includes(TEMPLATE_DATE_PLACEHOLDER)) {
    return title.replaceAll(TEMPLATE_DATE_PLACEHOLDER, dateText);
  }
  return title ? `${title} — ${dateText}` : dateText;
};

/**
 * the template's elements with `{data}` replaced in their texts (still sized
 * for the placeholder), and the ids of the texts that changed
 */
export const replaceTemplateDates = (
  elements: readonly ExcalidrawElement[],
  date: Date,
) => {
  const dateText = formatTemplateDate(date);
  const changedIds = new Set<string>();
  const replaced = elements.map((element) => {
    if (
      !isTextElement(element) ||
      element.isDeleted ||
      !element.originalText.includes(TEMPLATE_DATE_PLACEHOLDER)
    ) {
      return element;
    }
    changedIds.add(element.id);
    return {
      ...element,
      text: element.text.replaceAll(TEMPLATE_DATE_PLACEHOLDER, dateText),
      originalText: element.originalText.replaceAll(
        TEMPLATE_DATE_PLACEHOLDER,
        dateText,
      ),
    };
  });
  return { elements: replaced, changedIds };
};

/**
 * The template's drawing for a note of `date`: `{data}` replaced, and the
 * texts that changed measured again (with their fonts loaded first, or they
 * would keep the placeholder's width and cut the date).
 */
export const fillTemplateElements = async (
  elements: readonly ExcalidrawElement[],
  date: Date,
) => {
  const { elements: replaced, changedIds } = replaceTemplateDates(
    elements,
    date,
  );
  if (!changedIds.size) {
    return replaced;
  }
  const restored = restoreElements(replaced, null);
  try {
    await Fonts.loadElementsFonts(
      restored.filter((element) => changedIds.has(element.id)),
      document,
    );
  } catch (error) {
    // measured with a fallback font: a little off, still readable
    console.warn("Failed to load the template's fonts", error);
  }
  const elementsMap = arrayToMap(restored);
  return restored.map((element) =>
    changedIds.has(element.id) && isTextElement(element)
      ? {
          ...element,
          ...refreshTextDimensions(
            element,
            getContainerElement(element, elementsMap),
            elementsMap,
            element.originalText,
          ),
        }
      : element,
  );
};

/**
 * what a new note takes from the template's state: how it looks (background,
 * grid) and where it's scrolled, not the tool or selection it was left with
 */
const TEMPLATE_APP_STATE_KEYS = [
  "viewBackgroundColor",
  "gridSize",
  "gridStep",
  "gridModeEnabled",
  "scrollX",
  "scrollY",
  "zoom",
] as const;

export const getTemplateAppState = (appState: Note["appState"]) =>
  Object.fromEntries(
    TEMPLATE_APP_STATE_KEYS.filter((key) => appState[key] !== undefined).map(
      (key) => [key, appState[key]],
    ),
  ) as Note["appState"];

/** writes a copy of the template's drawing (and images) into `noteId` */
const copyTemplateInto = async (noteId: string, template: Note, date: Date) =>
  notesApi.update(noteId, {
    elements: await fillTemplateElements(template.elements, date),
    appState: getTemplateAppState(template.appState),
    files: template.files,
  });

/** a new note in `folderId` with a copy of the template's drawing */
export const createNoteFromTemplate = async (
  templateId: string,
  folderId: string | null,
  date = new Date(),
) => {
  const template = await notesApi.get(templateId);
  const note = await notesApi.create(
    getTitleFromTemplate(template.title, date),
    folderId,
  );
  return copyTemplateInto(note.id, template, date);
};

// ---- the daily note's template ----------------------------------------

export const DAILY_TEMPLATE_STORAGE_KEY = "excalidraw-notes-daily-template";

/** the template the daily notes start from (its note id, `null`: none),
 * per computer like the shortcuts */
const dailyTemplateSetting = createStoredSetting<string | null>({
  key: DAILY_TEMPLATE_STORAGE_KEY,
  getDefault: () => null,
  parse: (value) => (typeof value === "string" && value ? value : null),
});

export const getDailyTemplateId = dailyTemplateSetting.get;

/** `null`: daily notes start empty */
export const setDailyTemplateId = dailyTemplateSetting.set;

export const useDailyTemplateId = () =>
  useSyncExternalStore(dailyTemplateSetting.subscribe, getDailyTemplateId);

/** for tests */
export const resetDailyTemplateSetting = dailyTemplateSetting.reset;

/**
 * The daily note of `date`, created in "Notas Diárias" if needed: a new one
 * starts from the daily template, if one is chosen and still exists (an
 * existing note is never changed).
 */
export const getOrCreateDailyNote = async (date: Date) => {
  const isoDate = toISODate(date);
  const existing = await notesApi.findDaily(isoDate);
  if (existing) {
    return existing;
  }
  const note = await notesApi.daily(isoDate, getDailyNoteTitle(date));
  const templateId = getDailyTemplateId();
  // created just now (by this call, not another window's): still empty
  if (!templateId || note.hasThumbnail || note.needsThumbnail) {
    return note;
  }
  try {
    const template = await notesApi.get(templateId);
    return await copyTemplateInto(note.id, template, date);
  } catch (error) {
    // the template was deleted: the daily note starts empty
    console.warn("Failed to apply the daily note's template", error);
    return note;
  }
};
