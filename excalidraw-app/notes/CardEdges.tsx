import {
  CaptureUpdateAction,
  newElementWith,
  sceneCoordsToViewportCoords,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import { DARK_THEME_FILTER } from "@excalidraw/common";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type {
  AppState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/element/types";

import {
  cardRadius,
  cardScale,
  getCardData,
  isCardElement,
  layoutCard,
} from "./formattedCard";

import type { CardData, CardElement } from "./formattedCard";

/** a side of a card: top, bottom, right, left */
export type CardEdge = "n" | "s" | "e" | "w";

/** where a card goes on the canvas */
export type CardPlace = { x: number; y: number; width: number; height: number };

/** the narrowest a card gets by its sides, in its own units */
export const MIN_CARD_WIDTH = 160;

/** how far from a side (on the screen) the pointer still grabs it */
const EDGE_GRAB = 6;
/** near a corner the editor's own handle resizes it (both ways at once) */
const CORNER_ROOM = 12;
/** the handles drawn on the sides, on the screen */
const HANDLE_LONG = 18;
const HANDLE_SHORT = 6;

const EDGES: CardEdge[] = ["n", "e", "s", "w"];

/** a point of the canvas in a card's own unrotated frame (on the canvas) */
const toLocal = (element: ExcalidrawElement, x: number, y: number) => {
  const cx = element.x + element.width / 2;
  const cy = element.y + element.height / 2;
  const cos = Math.cos(-element.angle);
  const sin = Math.sin(-element.angle);
  return {
    x: cos * (x - cx) - sin * (y - cy) + element.width / 2,
    y: sin * (x - cx) + cos * (y - cy) + element.height / 2,
  };
};

/** the side of a card under a point of the canvas (not near its corners) */
export const cardEdgeAt = (
  element: CardElement,
  x: number,
  y: number,
  zoom: number,
): CardEdge | null => {
  const local = toLocal(element, x, y);
  const grab = EDGE_GRAB / zoom;
  const corner = CORNER_ROOM / zoom;
  const { width, height } = element;
  const alongX = local.x > corner && local.x < width - corner;
  const alongY = local.y > corner && local.y < height - corner;
  if (alongX && Math.abs(local.y) <= grab) {
    return "n";
  }
  if (alongX && Math.abs(local.y - height) <= grab) {
    return "s";
  }
  if (alongY && Math.abs(local.x - width) <= grab) {
    return "e";
  }
  if (alongY && Math.abs(local.x) <= grab) {
    return "w";
  }
  return null;
};

/**
 * A card dragged by one of its sides: the right and left ones change its
 * width (its text wraps again, at the same size), the top and bottom ones its
 * height (never shorter than its text). The new size of a card given its
 * edge and how far that edge moved, in the card's own unrotated frame (on the
 * canvas); the opposite side stays where it was.
 */
export const resizeCardByEdge = (
  element: CardElement,
  edge: CardEdge,
  dx: number,
  dy: number,
): { data: CardData; place: CardPlace; svg: string } => {
  const data = getCardData(element);
  const scale = cardScale(element);
  let next: CardData;
  if (edge === "e" || edge === "w") {
    const width = (element.width + (edge === "e" ? dx : -dx)) / scale;
    next = { ...data, width: Math.max(MIN_CARD_WIDTH, Math.round(width)) };
  } else {
    const height = (element.height + (edge === "s" ? dy : -dy)) / scale;
    const { contentHeight } = layoutCard({ ...data, height: undefined });
    // dragged back to its text: as tall as its text again
    next = {
      ...data,
      height: height - contentHeight < 4 ? undefined : Math.round(height),
    };
    if (next.height === undefined) {
      delete next.height;
    }
  }
  const width = next.width * scale;
  const height = layoutCard(next).height * scale;
  const radius = cardRadius(element, width, height);
  if (radius === undefined) {
    delete next.radius;
  } else {
    next.radius = radius;
  }
  const { svg } = layoutCard(next);

  // the opposite side stays put: the new rectangle in the card's frame, then
  // back on the canvas around its new center
  const left = edge === "w" ? element.width - width : 0;
  const top = edge === "n" ? element.height - height : 0;
  const cos = Math.cos(element.angle);
  const sin = Math.sin(element.angle);
  const ox = left + width / 2 - element.width / 2;
  const oy = top + height / 2 - element.height / 2;
  const cx = element.x + element.width / 2 + cos * ox - sin * oy;
  const cy = element.y + element.height / 2 + sin * ox + cos * oy;
  return {
    data: next,
    place: { x: cx - width / 2, y: cy - height / 2, width, height },
    svg,
  };
};

type Preview = {
  svg: string;
  left: number;
  top: number;
  width: number;
  height: number;
  angle: number;
};

type Handles = {
  /** the middle of each side, on the screen, relative to the editor */
  points: { edge: CardEdge; x: number; y: number }[];
  angle: number;
};

/** the one card selected, when its sides can be dragged */
const getResizableCard = (
  elements: readonly ExcalidrawElement[],
  appState: AppState,
) => {
  if (
    appState.viewModeEnabled ||
    appState.activeTool.type !== "selection" ||
    appState.editingTextElement ||
    appState.croppingElementId ||
    appState.selectedLinearElement
  ) {
    return null;
  }
  const ids = Object.keys(appState.selectedElementIds).filter(
    (id) => appState.selectedElementIds[id],
  );
  if (ids.length !== 1) {
    return null;
  }
  const element = elements.find((e) => e.id === ids[0]);
  return isCardElement(element) && !element.isDeleted && !element.locked
    ? element
    : null;
};

/**
 * The sides of a selected formatted text card: a small handle in the middle
 * of each one, and dragging a side changes only the card's width or only
 * its height (the editor's corners still scale all of it). While it's
 * dragged, the card's new picture is shown over it, so its text wraps live.
 */
export const CardEdges = ({
  api,
  containerRef,
  theme,
  editingId,
  resizingRef,
  onResize,
}: {
  api: ExcalidrawImperativeAPI | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  theme: "light" | "dark";
  /** the card being edited (its sides aren't dragged meanwhile) */
  editingId: string | null;
  /** true while a side is dragged */
  resizingRef: React.MutableRefObject<boolean>;
  /** saves a card's new size (and draws it again), its new picture's URL */
  onResize: (element: CardElement, data: CardData, place: CardPlace) => string;
}) => {
  const [handles, setHandles] = useState<Handles | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const editingRef = useRef(editingId);
  editingRef.current = editingId;
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;

  // the handles follow the selected card
  useEffect(() => {
    if (!api) {
      return;
    }
    const update = (
      elements: readonly ExcalidrawElement[],
      appState: AppState,
    ) => {
      const element = getResizableCard(elements, appState);
      const zoom = appState.zoom.value;
      const next: Handles | null =
        element &&
        element.id !== editingRef.current &&
        !resizingRef.current &&
        !appState.isResizing &&
        !appState.isRotating &&
        // too small on the screen: only the corners
        element.width * zoom > 5 * HANDLE_LONG &&
        element.height * zoom > 4 * HANDLE_LONG
          ? {
              angle: element.angle,
              points: EDGES.map((edge) => {
                const local = {
                  n: [element.width / 2, 0],
                  s: [element.width / 2, element.height],
                  e: [element.width, element.height / 2],
                  w: [0, element.height / 2],
                }[edge];
                const ox = local[0] - element.width / 2;
                const oy = local[1] - element.height / 2;
                const cos = Math.cos(element.angle);
                const sin = Math.sin(element.angle);
                const { x, y } = sceneCoordsToViewportCoords(
                  {
                    sceneX: element.x + element.width / 2 + cos * ox - sin * oy,
                    sceneY:
                      element.y + element.height / 2 + sin * ox + cos * oy,
                  },
                  appState,
                );
                return {
                  edge,
                  x: Math.round(x - appState.offsetLeft),
                  y: Math.round(y - appState.offsetTop),
                };
              }),
            }
          : null;
      setHandles((current) =>
        JSON.stringify(current) === JSON.stringify(next) ? current : next,
      );
    };
    update(api.getSceneElements(), api.getAppState());
    return api.onChange(update);
  }, [api, editingId, resizingRef, preview]);

  // a side dragged
  useEffect(() => {
    const container = containerRef.current;
    if (!api || !container) {
      return;
    }
    const scenePoint = (event: PointerEvent) =>
      viewportCoordsToSceneCoords(
        { clientX: event.clientX, clientY: event.clientY },
        api.getAppState(),
      );

    const onPointerDown = (event: PointerEvent) => {
      if (
        event.button !== 0 ||
        event.pointerType === "touch" ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        !(event.target as HTMLElement).closest?.("canvas") ||
        resizingRef.current
      ) {
        return;
      }
      const appState = api.getAppState();
      const element = getResizableCard(api.getSceneElements(), appState);
      if (!element || element.id === editingRef.current) {
        return;
      }
      const start = scenePoint(event);
      const zoom = appState.zoom.value;
      const edge = cardEdgeAt(element, start.x, start.y, zoom);
      if (!edge) {
        return;
      }
      // the editor would scale all of it: the app resizes it instead
      event.preventDefault();
      event.stopPropagation();
      resizingRef.current = true;
      setHandles(null);
      const target = event.target as HTMLElement;
      target.setPointerCapture?.(event.pointerId);
      let last: ReturnType<typeof resizeCardByEdge> | null = null;
      let frame = 0;
      let pending: PointerEvent | null = null;

      const show = (result: ReturnType<typeof resizeCardByEdge>) => {
        const state = api.getAppState();
        const { x, y } = sceneCoordsToViewportCoords(
          { sceneX: result.place.x, sceneY: result.place.y },
          state,
        );
        setPreview({
          svg: result.svg,
          left: x,
          top: y,
          width: result.place.width * state.zoom.value,
          height: result.place.height * state.zoom.value,
          angle: element.angle,
        });
      };

      const move = (moveEvent: PointerEvent) => {
        const point = scenePoint(moveEvent);
        const cos = Math.cos(-element.angle);
        const sin = Math.sin(-element.angle);
        const dx = point.x - start.x;
        const dy = point.y - start.y;
        if (!last && Math.hypot(dx, dy) * zoom < 2) {
          return;
        }
        last = resizeCardByEdge(
          element,
          edge,
          cos * dx - sin * dy,
          sin * dx + cos * dy,
        );
        show(last);
        // the element follows (its old picture, under the new one shown
        // over it), so the selection and what's around it follow too
        api.updateScene({
          elements: api
            .getSceneElementsIncludingDeleted()
            .map((e) =>
              e.id === element.id ? newElementWith(e, last!.place) : e,
            ),
          captureUpdate: CaptureUpdateAction.EVENTUALLY,
        });
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        moveEvent.stopPropagation();
        pending = moveEvent;
        if (!frame) {
          frame = requestAnimationFrame(() => {
            frame = 0;
            if (pending) {
              move(pending);
              pending = null;
            }
          });
        }
      };

      const end = (upEvent: PointerEvent) => {
        upEvent.stopPropagation();
        window.removeEventListener("pointermove", onPointerMove, true);
        window.removeEventListener("pointerup", end, true);
        window.removeEventListener("pointercancel", end, true);
        cancelAnimationFrame(frame);
        if (pending) {
          move(pending);
        }
        target.releasePointerCapture?.(event.pointerId);
        if (!last) {
          resizingRef.current = false;
          setPreview(null);
          return;
        }
        const url = onResizeRef.current(element, last.data, last.place);
        // the new picture is shown over the card until the canvas has it
        const image = new Image();
        image.src = url;
        image
          .decode()
          .catch(() => {})
          .then(
            () =>
              new Promise((resolve) => {
                window.setTimeout(resolve, 60);
              }),
          )
          .then(() => {
            resizingRef.current = false;
            setPreview(null);
          });
      };

      window.addEventListener("pointermove", onPointerMove, true);
      window.addEventListener("pointerup", end, true);
      window.addEventListener("pointercancel", end, true);
    };

    container.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      container.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [api, containerRef, resizingRef]);

  const root = containerRef.current?.querySelector(".excalidraw");
  return (
    <>
      {handles &&
        root &&
        createPortal(
          <div className="fcard-edges" aria-hidden="true">
            {handles.points.map(({ edge, x, y }) => {
              const across = edge === "n" || edge === "s";
              const width = across ? HANDLE_LONG : HANDLE_SHORT;
              const height = across ? HANDLE_SHORT : HANDLE_LONG;
              return (
                <span
                  key={edge}
                  className="fcard-edges__handle"
                  style={{
                    left: x - width / 2,
                    top: y - height / 2,
                    width,
                    height,
                    transform: `rotate(${handles.angle}rad)`,
                    // drawn like the editor's own handles, on a canvas that
                    // the dark theme turns dark with a filter
                    filter: theme === "dark" ? DARK_THEME_FILTER : undefined,
                  }}
                />
              );
            })}
          </div>,
          root,
        )}
      {preview &&
        root &&
        createPortal(
          <div
            className="fcard-resize-preview"
            aria-hidden="true"
            style={{
              left: preview.left,
              top: preview.top,
              width: preview.width,
              height: preview.height,
              transform: `rotate(${preview.angle}rad)`,
              filter: theme === "dark" ? DARK_THEME_FILTER : undefined,
            }}
            // the card's own picture (drawn by the app, its texts escaped)
            dangerouslySetInnerHTML={{ __html: preview.svg }}
          />,
          root,
        )}
    </>
  );
};
