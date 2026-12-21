import {
  exportScene,
  getDataURL,
  getNonDeletedElements,
  restoreElements,
} from "@excalidraw/excalidraw";
import { cleanAppStateForExport } from "@excalidraw/excalidraw/appState";

import type { ExcalidrawElement, FileId } from "@excalidraw/element/types";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
} from "@excalidraw/excalidraw/types";

import {
  getCardData,
  hasImage,
  isCardElement,
  layoutCard,
  svgToDataURL,
} from "./formattedCard";

const THUMBNAIL_MAX_SIZE = 480;

/**
 * PNG data URL of a note's thumbnail (`null`: nothing to show). The scene may
 * come straight from the API, so its elements are normalized first.
 */
export const renderThumbnail = async ({
  elements,
  appState,
  files,
}: {
  elements: readonly ExcalidrawElement[];
  appState: Partial<AppState>;
  files: BinaryFiles;
}) => {
  let visibleElements = getNonDeletedElements(restoreElements(elements, null));
  if (!visibleElements.length) {
    return null;
  }
  // thumbnails are light: a card whose photos were drawn for the dark theme
  // (inverted, for its filter) is drawn again for the light one
  const lightFiles: BinaryFiles = { ...files };
  visibleElements = visibleElements.map((element) => {
    if (!isCardElement(element)) {
      return element;
    }
    const data = getCardData(element);
    if (data.theme !== "dark" || !data.blocks.some(hasImage)) {
      return element;
    }
    const fileId = `${element.fileId}-light` as FileId;
    lightFiles[fileId] = {
      id: fileId,
      mimeType: "image/svg+xml",
      dataURL: svgToDataURL(
        layoutCard({ ...data, theme: "light" }).svg,
      ) as BinaryFileData["dataURL"],
      created: Date.now(),
    };
    return { ...element, fileId };
  });
  const blob = await exportScene({
    type: "png",
    data: {
      elements: visibleElements,
      appState: cleanAppStateForExport(appState),
      files: lightFiles,
    },
    config: { maxWidthOrHeight: THUMBNAIL_MAX_SIZE, padding: 16 },
  });
  return getDataURL(blob);
};
