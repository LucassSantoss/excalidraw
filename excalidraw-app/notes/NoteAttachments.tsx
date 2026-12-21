import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  newElementWith,
  sceneCoordsToViewportCoords,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import { FONT_FAMILY } from "@excalidraw/common";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type {
  AppState,
  BinaryFileData,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/element/types";

import {
  getDraggedKind,
  isMarkdownFile,
  isPdfFile,
  MAX_PDF_PAGES,
  newFileId,
  PAGE_SCALE_ON_CANVAS,
  renderPdfPages,
} from "./attachments";
import {
  CARD_KEY,
  CARD_STYLE,
  cardRadius,
  cardScale,
  DEFAULT_CARD_WIDTH,
  getCardData,
  getCardRadius,
  hasImage,
  isCardElement,
  isCardEmpty,
  layoutCard,
  parseMarkdown,
  svgToDataURL,
} from "./formattedCard";
import { isImageFile, resolveCardImages } from "./cardImages";
import { openInBrowser } from "./textUrls";
import { FormattedCardEditor } from "./FormattedCardEditor";
import { CardEdges } from "./CardEdges";

import type { CardEditorPosition } from "./FormattedCardEditor";
import type { CardPlace } from "./CardEdges";
import type { CardData, CardElement } from "./formattedCard";

/** the key that makes a formatted text card where the mouse is */
export const FORMATTED_CARD_KEY = "m";

/** how many pages of a PDF the editor takes in at once */
const PDF_FILES_BATCH = 4;

const formattedTextIcon = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 15V9l2 2 2-2v6M14 13l2 2 2-2M16 15V9" />
  </svg>
);

const isWritable = (target: EventTarget | null) => {
  const element = target as HTMLElement | null;
  return (
    !!element &&
    (element.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName))
  );
};

/**
 * draws a card's picture: a new file each time, so the canvas shows it. Its
 * photos are drawn for the theme (inverted for the dark one, which inverts
 * the whole picture).
 */
const drawCard = (cardData: CardData, theme: "light" | "dark") => {
  const fileId = newFileId();
  const data: CardData = { ...cardData, fileId };
  if (cardData.blocks.some(hasImage)) {
    data.theme = theme;
  } else {
    delete data.theme;
  }
  const layout = layoutCard(data);
  const file: BinaryFileData = {
    id: fileId,
    mimeType: "image/svg+xml",
    dataURL: svgToDataURL(layout.svg) as BinaryFileData["dataURL"],
    created: Date.now(),
  };
  return { layout, file, data };
};

/** the topmost card at a point of the canvas, and the point in its units */
const cardAt = (
  elements: readonly ExcalidrawElement[],
  x: number,
  y: number,
) => {
  for (let i = elements.length - 1; i >= 0; i--) {
    const element = elements[i];
    if (!isCardElement(element) || element.isDeleted) {
      continue;
    }
    // into the card's unrotated frame
    const cx = element.x + element.width / 2;
    const cy = element.y + element.height / 2;
    const cos = Math.cos(-element.angle);
    const sin = Math.sin(-element.angle);
    const lx = cos * (x - cx) - sin * (y - cy) + element.width / 2;
    const ly = sin * (x - cx) + cos * (y - cy) + element.height / 2;
    if (lx >= 0 && ly >= 0 && lx <= element.width && ly <= element.height) {
      const scale = cardScale(element);
      return { element, x: lx / scale, y: ly / scale };
    }
  }
  return null;
};

/**
 * PDFs and Markdown files dropped on a note, and formatted text cards: the
 * Markdown button next to the toolbar and the M key make one, double click
 * (or Enter) edits it, and the boxes of its checklist are clicked to check
 * them. All in the app: to the editor a card is just an image.
 */
export const NoteAttachments = ({
  api,
  containerRef,
  theme,
}: {
  api: ExcalidrawImperativeAPI | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  theme: "light" | "dark";
}) => {
  const [editing, setEditing] = useState<{
    id: string;
    data: CardData;
  } | null>(null);
  const [position, setPosition] = useState<CardEditorPosition | null>(null);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  // a card selected: the editor's hint ("double click the image or press
  // Enter to crop the image") would be wrong, a double click edits it
  useEffect(() => {
    const container = containerRef.current;
    if (!api || !container) {
      return;
    }
    const update = () => {
      const { selectedElementIds } = api.getAppState();
      const ids = Object.keys(selectedElementIds).filter(
        (id) => selectedElementIds[id],
      );
      const element =
        ids.length === 1
          ? api.getSceneElements().find((element) => element.id === ids[0])
          : undefined;
      container.classList.toggle(
        "note-editor--card-selected",
        !!element && isCardElement(element),
      );
    };
    update();
    const unsubscribe = api.onChange(update);
    return () => {
      unsubscribe();
      container.classList.remove("note-editor--card-selected");
    };
  }, [api, containerRef]);
  /** opens the editor of a card (unselected: no handles around the editor) */
  const edit = useCallback(
    (element: CardElement) => {
      api?.updateScene({
        appState: { selectedElementIds: {}, selectedGroupIds: {} },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      setEditing({ id: element.id, data: getCardData(element) });
    },
    [api],
  );
  const [dragKind, setDragKind] = useState<"pdf" | "markdown" | null>(null);
  const pointerRef = useRef<{ clientX: number; clientY: number } | null>(null);

  const replaceElements = useCallback(
    (
      updated: Map<string, ExcalidrawElement>,
      added: ExcalidrawElement[] = [],
      captureUpdate: keyof typeof CaptureUpdateAction = "IMMEDIATELY",
    ) => {
      if (!api) {
        return;
      }
      api.updateScene({
        elements: [
          ...api
            .getSceneElementsIncludingDeleted()
            .map((element) => updated.get(element.id) ?? element),
          ...added,
        ],
        captureUpdate: CaptureUpdateAction[captureUpdate],
      });
    },
    [api],
  );

  /** saves a card's new content (and draws it again) */
  const updateCard = useCallback(
    (
      element: CardElement,
      data: CardData,
      captureUpdate: keyof typeof CaptureUpdateAction = "IMMEDIATELY",
    ) => {
      if (!api) {
        return;
      }
      const {
        layout,
        file,
        data: drawn,
      } = drawCard(
        {
          ...data,
          radius: cardRadius(element),
        },
        themeRef.current,
      );
      api.addFiles([file]);
      replaceElements(
        new Map([
          [
            element.id,
            newElementWith(element, {
              fileId: file.id,
              status: "saved",
              height: layout.height * cardScale(element),
              customData: { ...element.customData, [CARD_KEY]: drawn },
            }),
          ],
        ]),
        [],
        captureUpdate,
      );
    },
    [api, replaceElements],
  );

  /** a card's sides dragged: its new size, drawn again */
  const resizingRef = useRef(false);
  const resizeCard = useCallback(
    (card: CardElement, data: CardData, place: CardPlace) => {
      const { file, data: drawn } = drawCard(data, themeRef.current);
      api?.addFiles([file]);
      // the element as it is now (it followed the drag, with newer versions)
      const latest = api?.getSceneElements().find((e) => e.id === card.id);
      const element = isCardElement(latest) ? latest : card;
      replaceElements(
        new Map([
          [
            element.id,
            newElementWith(element, {
              ...place,
              fileId: file.id,
              status: "saved",
              customData: { ...element.customData, [CARD_KEY]: drawn },
            }),
          ],
        ]),
      );
      return file.dataURL;
    },
    [api, replaceElements],
  );

  // a card's edges turned round or sharp (or a round card resized): its
  // picture drawn again with corners that follow the element's. Also a
  // picture that doesn't match its card's data (after undo).
  useEffect(() => {
    if (!api) {
      return;
    }
    let pending = false;
    const update = (
      elements: readonly ExcalidrawElement[],
      appState: AppState,
    ) => {
      if (pending || appState.isResizing || resizingRef.current) {
        return;
      }
      const stale = elements.filter((element): element is CardElement => {
        if (!isCardElement(element) || element.isDeleted) {
          return false;
        }
        const data = getCardData(element);
        return (
          (!!data.fileId && data.fileId !== element.fileId) ||
          // its photos drawn for the other theme
          (data.blocks.some(hasImage) && (data.theme ?? "light") !== theme) ||
          Math.abs(
            (cardRadius(element) ?? CARD_STYLE.radius) - getCardRadius(data),
          ) > 0.25
        );
      });
      if (!stale.length) {
        return;
      }
      // not inside the editor's own update
      pending = true;
      queueMicrotask(() => {
        pending = false;
        const scene = api.getSceneElements();
        stale.forEach((card) => {
          const element = scene.find((e) => e.id === card.id);
          if (isCardElement(element) && !element.isDeleted) {
            updateCard(element, getCardData(element), "NEVER");
          }
        });
      });
    };
    update(api.getSceneElements(), api.getAppState());
    return api.onChange(update);
  }, [api, updateCard, theme]);

  /** adds a card with its top left corner at a point of the canvas */
  const addCard = useCallback(
    (
      data: CardData,
      at: { x: number; y: number },
      { edit }: { edit: boolean },
    ) => {
      if (!api) {
        return null;
      }
      const { layout, file, data: drawn } = drawCard(data, themeRef.current);
      api.addFiles([file]);
      const [element] = convertToExcalidrawElements([
        {
          type: "image",
          x: at.x,
          y: at.y,
          width: data.width,
          height: layout.height,
          fileId: file.id,
          status: "saved",
          customData: { [CARD_KEY]: drawn },
        },
      ]);
      replaceElements(new Map(), [element]);
      if (edit) {
        setEditing({ id: element.id, data: drawn });
      } else {
        api.updateScene({
          appState: { selectedElementIds: { [element.id]: true } },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }
      return element;
    },
    [api, replaceElements],
  );

  const scenePoint = useCallback(
    (clientX: number, clientY: number) =>
      viewportCoordsToSceneCoords({ clientX, clientY }, api!.getAppState()),
    [api],
  );

  /** a new empty card where the mouse is (or in the middle of the view) */
  const createCardHere = useCallback(
    (fromPointer: boolean) => {
      if (!api) {
        return;
      }
      const appState = api.getAppState();
      const pointer = fromPointer ? pointerRef.current : null;
      const at = pointer
        ? scenePoint(pointer.clientX, pointer.clientY)
        : (() => {
            const center = scenePoint(
              appState.offsetLeft + appState.width / 2,
              appState.offsetTop + appState.height / 2,
            );
            return {
              x: center.x - DEFAULT_CARD_WIDTH / 2,
              y: center.y - 60,
            };
          })();
      api.setActiveTool({ type: "selection" });
      addCard({ v: 1, blocks: [], width: DEFAULT_CARD_WIDTH }, at, {
        edit: true,
      });
    },
    [api, addCard, scenePoint],
  );

  // where the editor goes: over its card, following scrolling and zoom
  useEffect(() => {
    if (!api || !editing) {
      setPosition(null);
      return;
    }
    const update = (
      elements: readonly ExcalidrawElement[],
      appState: AppState,
    ) => {
      const element = elements.find((e) => e.id === editing.id);
      if (!isCardElement(element) || element.isDeleted) {
        setEditing(null);
        return;
      }
      const { x, y } = sceneCoordsToViewportCoords(
        { sceneX: element.x, sceneY: element.y },
        appState,
      );
      const scale = cardScale(element);
      const next = {
        left: x,
        top: y,
        scale: appState.zoom.value * scale,
        minHeight: element.height / scale,
      };
      setPosition((current) =>
        current &&
        current.left === next.left &&
        current.top === next.top &&
        current.scale === next.scale &&
        current.minHeight === next.minHeight
          ? current
          : next,
      );
    };
    update(api.getSceneElements(), api.getAppState());
    return api.onChange(update);
  }, [api, editing]);

  const finishEditing = useCallback(
    (data: CardData) => {
      if (!api || !editing) {
        return;
      }
      const element = api
        .getSceneElementsIncludingDeleted()
        .find((e) => e.id === editing.id);
      setEditing(null);
      if (!isCardElement(element)) {
        return;
      }
      if (isCardEmpty(data)) {
        // an empty card isn't kept
        replaceElements(
          new Map([[element.id, newElementWith(element, { isDeleted: true })]]),
        );
      } else if (
        JSON.stringify(data.blocks) !==
        JSON.stringify(getCardData(element).blocks)
      ) {
        updateCard(element, data);
      }
      containerRef.current
        ?.querySelector<HTMLElement>(".excalidraw")
        ?.focus({ preventScroll: true });
    },
    [api, editing, replaceElements, updateCard, containerRef],
  );

  // mouse and keyboard on the canvas
  useEffect(() => {
    const container = containerRef.current;
    if (!api || !container) {
      return;
    }
    const onPointerMove = (event: PointerEvent) => {
      pointerRef.current = { clientX: event.clientX, clientY: event.clientY };
    };

    const hitCard = (event: MouseEvent) => {
      if (
        !(event.target as HTMLElement).closest?.("canvas") ||
        api.getAppState().viewModeEnabled
      ) {
        return null;
      }
      const point = scenePoint(event.clientX, event.clientY);
      return cardAt(api.getSceneElements(), point.x, point.y);
    };

    // a click on a box of a checklist checks it; Cmd+click (macOS) or
    // Ctrl+click on a link opens it in the browser
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.button === 0 &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey
      ) {
        const hit = hitCard(event);
        const link =
          hit &&
          layoutCard(getCardData(hit.element)).links.find(
            (l) =>
              hit.x >= l.x &&
              hit.x <= l.x + l.width &&
              hit.y >= l.y &&
              hit.y <= l.y + l.height,
          );
        if (link) {
          event.preventDefault();
          event.stopPropagation();
          openInBrowser(link.href);
        }
        return;
      }
      if (
        event.button !== 0 ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        api.getAppState().activeTool.type !== "selection"
      ) {
        return;
      }
      const hit = hitCard(event);
      if (!hit) {
        return;
      }
      const data = getCardData(hit.element);
      const box = layoutCard(data).boxes.find(
        (b) =>
          hit.x >= b.x - 4 &&
          hit.x <= b.x + b.size + 4 &&
          hit.y >= b.y - 4 &&
          hit.y <= b.y + b.size + 4,
      );
      if (!box) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      updateCard(hit.element, {
        ...data,
        blocks: data.blocks.map((block, index) =>
          index === box.block ? { ...block, done: !block.done } : block,
        ),
      });
    };

    const onDoubleClick = (event: MouseEvent) => {
      const hit = hitCard(event);
      if (hit) {
        event.preventDefault();
        event.stopPropagation();
        edit(hit.element);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        isWritable(event.target) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.isComposing
      ) {
        return;
      }
      const appState = api.getAppState();
      if (
        appState.viewModeEnabled ||
        appState.editingTextElement ||
        appState.openDialog ||
        appState.openMenu ||
        appState.contextMenu
      ) {
        return;
      }
      if (event.key.toLowerCase() === FORMATTED_CARD_KEY && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        createCardHere(true);
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        const selected = api
          .getSceneElements()
          .filter((element) => appState.selectedElementIds[element.id]);
        if (selected.length === 1 && isCardElement(selected[0])) {
          event.preventDefault();
          event.stopPropagation();
          edit(selected[0]);
        }
      }
    };

    container.addEventListener("pointermove", onPointerMove, true);
    container.addEventListener("pointerdown", onPointerDown, true);
    container.addEventListener("dblclick", onDoubleClick, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      container.removeEventListener("pointermove", onPointerMove, true);
      container.removeEventListener("pointerdown", onPointerDown, true);
      container.removeEventListener("dblclick", onDoubleClick, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [api, containerRef, scenePoint, updateCard, createCardHere, edit]);

  // PDFs and Markdown files dropped on the note
  const addPdf = useCallback(
    async (file: File, at: { x: number; y: number }) => {
      if (!api) {
        return;
      }
      api.setToast({ message: `Abrindo ${file.name}…` });
      try {
        const { pages, pageCount } = await renderPdfPages(
          file,
          (done, total) =>
            total > 1 &&
            api.setToast({
              message: `Lendo ${file.name}: página ${Math.min(
                done + 1,
                total,
              )} de ${total}…`,
            }),
        );
        // a few pages at a time, so the app keeps answering while the
        // editor takes them in
        for (let start = 0; start < pages.length; start += PDF_FILES_BATCH) {
          api.addFiles(
            pages
              .slice(start, start + PDF_FILES_BATCH)
              .map((page) => page.file),
          );
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        const gap = 40;
        let x = at.x;
        const elements = convertToExcalidrawElements([
          {
            type: "text",
            x: at.x,
            y: at.y - 34,
            text: `${file.name}  ·  ${pageCount} ${
              pageCount === 1 ? "página" : "páginas"
            }`,
            fontSize: 16,
            fontFamily: FONT_FAMILY.Nunito,
            strokeColor: "#868e96",
          },
          ...pages.map((page, index) => {
            const width = page.width * PAGE_SCALE_ON_CANVAS;
            const element = {
              type: "image" as const,
              x,
              y: at.y,
              width,
              height: page.height * PAGE_SCALE_ON_CANVAS,
              fileId: page.file.id,
              status: "saved" as const,
              locked: true,
              customData: {
                attachment: {
                  name: file.name,
                  page: index + 1,
                  text: page.text,
                },
              },
            };
            x += width + gap;
            return element;
          }),
        ]);
        replaceElements(new Map(), elements);
        api.setToast({
          message:
            pageCount > MAX_PDF_PAGES
              ? `Anexei as ${MAX_PDF_PAGES} primeiras páginas de ${pageCount}. As páginas ficam travadas: desenhe por cima com a caneta (P).`
              : `PDF anexado. As páginas ficam travadas: desenhe por cima com a caneta (P).`,
          duration: 5000,
          closable: true,
        });
      } catch (error: any) {
        console.error("Failed to open the PDF", error);
        api.setToast({
          message: `Não foi possível abrir ${file.name}: ${error.message}`,
          closable: true,
        });
      }
    },
    [api, replaceElements],
  );

  const addMarkdown = useCallback(
    async (file: File, at: { x: number; y: number }, images: File[] = []) => {
      let blocks = parseMarkdown(await file.text());
      if (blocks.some((block) => block.type === "image")) {
        api?.setToast({ message: `Abrindo as imagens de ${file.name}…` });
        const result = await resolveCardImages(blocks, images);
        blocks = result.blocks;
        api?.setToast(
          result.missing
            ? {
                message:
                  result.missing === 1
                    ? "Uma imagem não foi encontrada. Para trazer as imagens do seu computador, arraste-as junto com o .md."
                    : `${result.missing} imagens não foram encontradas. Para trazer as imagens do seu computador, arraste-as junto com o .md.`,
                duration: 6000,
                closable: true,
              }
            : null,
        );
      }
      addCard(
        {
          v: 1,
          title: file.name,
          blocks: blocks.length ? blocks : [{ type: "p", text: "" }],
          width: 480,
        },
        at,
        { edit: false },
      );
    },
    [api, addCard],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!api || !container) {
      return;
    }
    let depth = 0;
    const onDragEnter = (event: DragEvent) => {
      const kind = getDraggedKind(event.dataTransfer);
      if (kind) {
        depth++;
        setDragKind(kind);
      }
    };
    const onDragLeave = (event: DragEvent) => {
      if (getDraggedKind(event.dataTransfer) && --depth <= 0) {
        depth = 0;
        setDragKind(null);
      }
    };
    const onDragOver = (event: DragEvent) => {
      if (getDraggedKind(event.dataTransfer)) {
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = "copy";
        }
      }
    };
    const onDrop = (event: DragEvent) => {
      depth = 0;
      setDragKind(null);
      const files = Array.from(event.dataTransfer?.files ?? []);
      const ours = files.filter((f) => isPdfFile(f) || isMarkdownFile(f));
      // pictures dropped with a .md are its own (`![...](mapa.png)`)
      const images = ours.some(isMarkdownFile) ? files.filter(isImageFile) : [];
      if (!ours.length || ours.length + images.length !== files.length) {
        // anything else (images, scenes...) is the editor's
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      let at: { x: number; y: number } = scenePoint(
        event.clientX,
        event.clientY,
      );
      for (const file of ours) {
        if (isPdfFile(file)) {
          addPdf(file, at);
        } else {
          addMarkdown(file, at, images);
        }
        at = { x: at.x + 40, y: at.y + 40 };
      }
    };
    container.addEventListener("dragenter", onDragEnter, true);
    container.addEventListener("dragleave", onDragLeave, true);
    container.addEventListener("dragover", onDragOver, true);
    container.addEventListener("drop", onDrop, true);
    return () => {
      container.removeEventListener("dragenter", onDragEnter, true);
      container.removeEventListener("dragleave", onDragLeave, true);
      container.removeEventListener("dragover", onDragOver, true);
      container.removeEventListener("drop", onDrop, true);
    };
  }, [api, containerRef, scenePoint, addPdf, addMarkdown]);

  return (
    <>
      <CardEdges
        api={api}
        containerRef={containerRef}
        theme={theme}
        editingId={editing?.id ?? null}
        resizingRef={resizingRef}
        onResize={resizeCard}
      />
      <FormattedTextButton
        api={api}
        containerRef={containerRef}
        onClick={() => createCardHere(false)}
      />
      {editing &&
        position &&
        createPortal(
          <FormattedCardEditor
            key={editing.id}
            data={editing.data}
            theme={theme}
            position={position}
            onDone={finishEditing}
          />,
          document.body,
        )}
      {dragKind &&
        containerRef.current?.querySelector(".excalidraw") &&
        createPortal(
          <div className="fcard-drop" aria-hidden="true">
            <div className="fcard-drop__message">
              {dragKind === "pdf" ? (
                <>
                  Solte para anexar o PDF
                  <small>
                    cada página fica travada na nota; desenhe por cima com a
                    caneta
                  </small>
                </>
              ) : (
                <>
                  Solte para criar um cartão com o Markdown
                  <small>títulos, listas e tarefas já formatados</small>
                </>
              )}
            </div>
          </div>,
          containerRef.current.querySelector(".excalidraw")!,
        )}
    </>
  );
};

/** the formatted text button (Markdown icon), against the left side of the
 * editor's toolbar */
const FormattedTextButton = ({
  api,
  containerRef,
  onClick,
}: {
  api: ExcalidrawImperativeAPI | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onClick: () => void;
}) => {
  const [place, setPlace] = useState<{
    right: number;
    top: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!api || !container) {
      return;
    }
    const measure = () => {
      const appState = api.getAppState();
      const toolbar = container.querySelector(".App-toolbar");
      if (!toolbar || appState.viewModeEnabled || appState.zenModeEnabled) {
        setPlace(null);
        return;
      }
      const rect = toolbar.getBoundingClientRect();
      // the menu's button (its corner, `.exc-region-top-left`, stretches to
      // the toolbar since the editor's regions layout)
      const menu = container
        .querySelector(".main-menu-trigger, .excalidraw-ui-top-left")
        ?.getBoundingClientRect();
      const room = rect.left - 8 - (menu ? menu.right + 8 : 0);
      const next =
        room < rect.height
          ? null
          : {
              right: window.innerWidth - rect.left + 8,
              top: rect.top,
              height: rect.height,
            };
      setPlace((current) =>
        JSON.stringify(current) === JSON.stringify(next) ? current : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    const toolbar = container.querySelector(".App-toolbar");
    if (toolbar) {
      observer.observe(toolbar);
    }
    // the toolbar moves without changing size when the columns around it
    // do (the title, the "↰ N" of the notes citing this one and the save status
    // arrive after it): watching the columns catches that
    container
      .querySelectorAll(".exc-region-columns > *")
      .forEach((column) => observer.observe(column));
    // and, in case something else moves it while the note opens, a few
    // more looks
    const timers = [150, 600, 1500].map((ms) => window.setTimeout(measure, ms));
    window.addEventListener("resize", measure);
    const unsubscribe = api.onChange(() => measure());
    return () => {
      observer.disconnect();
      timers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener("resize", measure);
      unsubscribe();
    };
  }, [api, containerRef]);

  const root = containerRef.current?.querySelector(".excalidraw");
  if (!place || !root) {
    return null;
  }
  return createPortal(
    <button
      type="button"
      className="fcard-button"
      style={{
        right: place.right,
        top: place.top,
        height: place.height,
        width: place.height,
      }}
      title={`Texto formatado (${FORMATTED_CARD_KEY.toUpperCase()})`}
      aria-label="Texto formatado"
      onClick={onClick}
    >
      {formattedTextIcon}
    </button>,
    root,
  );
};
