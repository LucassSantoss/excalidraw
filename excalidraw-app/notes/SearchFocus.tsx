/**
 * Opened from a search result found in an attachment (a formatted text card
 * or a PDF page): brings that card or page into view, outlines it for a
 * moment and says where the text was found.
 */
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { useEffect, useState } from "react";

import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import {
  describeFoundAt,
  onOpenedAtAttachment,
  takeOpenedAtAttachment,
} from "./attachmentSearch";

import "./SearchFocus.scss";

const OUTLINE_DURATION = 2400;
const SCROLL_DURATION = 450;
const OUTLINE_PADDING = 6;

type Rect = { left: number; top: number; width: number; height: number };

export const SearchFocus = ({
  api,
  noteId,
  loaded,
}: {
  api: ExcalidrawImperativeAPI | null;
  noteId: string;
  /** resolves once the note is in the editor */
  loaded: Promise<unknown>;
}) => {
  const [rect, setRect] = useState<Rect | null>(null);

  useEffect(() => {
    if (!api) {
      return;
    }
    let cancelled = false;
    const timers: number[] = [];
    const show = () => {
      const attachment = takeOpenedAtAttachment(noteId);
      if (!attachment) {
        return;
      }
      timers.forEach(clearTimeout);
      setRect(null);
      loaded.then(() => {
        // the scene is set on the next render
        timers.push(
          window.setTimeout(() => {
            if (cancelled) {
              return;
            }
            const element = api
              .getSceneElements()
              .find((element) => element.id === attachment.elementId);
            if (!element) {
              return;
            }
            // the outline shows it, not a selection left from before
            api.selection.clear({ captureUpdate: CaptureUpdateAction.NEVER });
            api.setViewport({
              target: element,
              fit: attachment.kind === "pdf" ? "contain" : "scale-down",
              animation: { duration: SCROLL_DURATION },
              offsets: { top: 104, bottom: 84, left: 48, right: 48, ui: true },
            });
            api.setToast({
              message: describeFoundAt(attachment),
              duration: 3000,
            });
            timers.push(
              window.setTimeout(() => {
                const { scrollX, scrollY, zoom, offsetLeft, offsetTop } =
                  api.getAppState();
                setRect({
                  left:
                    (element.x + scrollX) * zoom.value +
                    offsetLeft -
                    OUTLINE_PADDING,
                  top:
                    (element.y + scrollY) * zoom.value +
                    offsetTop -
                    OUTLINE_PADDING,
                  width: element.width * zoom.value + OUTLINE_PADDING * 2,
                  height: element.height * zoom.value + OUTLINE_PADDING * 2,
                });
                timers.push(
                  window.setTimeout(() => setRect(null), OUTLINE_DURATION),
                );
              }, SCROLL_DURATION + 60),
            );
          }, 50),
        );
      });
    };
    show();
    const stopListening = onOpenedAtAttachment(show);
    return () => {
      cancelled = true;
      stopListening();
      timers.forEach(clearTimeout);
    };
  }, [api, noteId, loaded]);

  // moving around the canvas leaves the outline behind: it goes
  useEffect(() => {
    if (!rect) {
      return;
    }
    const clear = () => setRect(null);
    window.addEventListener("wheel", clear, { passive: true });
    window.addEventListener("pointerdown", clear);
    return () => {
      window.removeEventListener("wheel", clear);
      window.removeEventListener("pointerdown", clear);
    };
  }, [rect]);

  return rect ? (
    <div
      className="search-focus"
      style={rect}
      aria-hidden="true"
      data-testid="search-focus"
    />
  ) : null;
};
