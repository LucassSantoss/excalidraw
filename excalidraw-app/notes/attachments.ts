/**
 * Files dropped on a note: a PDF becomes its pages, as pictures locked in
 * place to write and draw over; a Markdown file becomes a formatted text
 * card (`formattedCard.ts`).
 */

import type { BinaryFileData } from "@excalidraw/excalidraw/types";
import type { FileId } from "@excalidraw/element/types";

export const isPdfFile = (file: File) =>
  file.type === "application/pdf" || /\.pdf$/i.test(file.name);

export const isMarkdownFile = (file: File) =>
  /^text\/(x-)?markdown$/.test(file.type) ||
  /\.(md|markdown|mdown|mkd)$/i.test(file.name);

/** what a file being dragged over the note is, as far as can be told */
export const getDraggedKind = (
  dataTransfer: DataTransfer | null,
): "pdf" | "markdown" | null => {
  if (!dataTransfer || !Array.from(dataTransfer.types).includes("Files")) {
    return null;
  }
  const types = Array.from(dataTransfer.items ?? []).map((item) => item.type);
  if (types.includes("application/pdf")) {
    return "pdf";
  }
  if (types.some((type) => /^text\/(x-)?markdown$/.test(type))) {
    return "markdown";
  }
  return null;
};

/** at most this many pages of a PDF are added to a note */
export const MAX_PDF_PAGES = 40;
/**
 * How wide a page is drawn, in pixels: sharp up to about twice its size on
 * the canvas, while keeping a page light (each page is saved in the note,
 * and the editor reads it all when the note opens)
 */
const PAGE_RENDER_WIDTH = 1000;
/** how much a page is compressed (WebP, or JPEG where there's no WebP) */
const PAGE_WEBP_QUALITY = 0.7;
const PAGE_JPEG_QUALITY = 0.75;
/** a page's width on the canvas, relative to its size in points */
export const PAGE_SCALE_ON_CANVAS = 0.8;

export type PdfPage = {
  file: BinaryFileData;
  /** size in points (1/72 in) */
  width: number;
  height: number;
  /** the page's text (empty for a scanned page), for searching notes */
  text: string;
};

/** a PDF page's text, in reading order, with its line breaks */
const readPageText = async (page: any): Promise<string> => {
  const content = await page.getTextContent();
  let text = "";
  for (const item of content.items as { str?: string; hasEOL?: boolean }[]) {
    if (typeof item.str !== "string") {
      continue;
    }
    text += item.str;
    if (item.hasEOL) {
      text += "\n";
    }
  }
  return text
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

const newFileId = () =>
  (crypto.randomUUID?.() ??
    `${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2)}`) as FileId;

/** reads a blob as a `data:` URL, without blocking the app */
const blobToDataURL = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** a canvas as a compressed picture: WebP where the app has it, else JPEG */
const encodePage = async (canvas: HTMLCanvasElement) => {
  const encode = (type: string, quality: number) =>
    new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, type, quality),
    );
  const webp = await encode("image/webp", PAGE_WEBP_QUALITY);
  // a browser without WebP gives back a PNG
  if (webp?.type === "image/webp") {
    return blobToDataURL(webp);
  }
  const jpeg = await encode("image/jpeg", PAGE_JPEG_QUALITY);
  if (!jpeg) {
    throw new Error("could not draw the page");
  }
  return blobToDataURL(jpeg);
};

/** lets the app draw a frame (and answer the user) between two pages */
const nextFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });

/**
 * Draws the pages of a PDF as pictures, one at a time, letting the app run
 * between them; `onPage` tells how far it got
 */
export const renderPdfPages = async (
  file: File,
  onPage?: (done: number, total: number) => void,
): Promise<{ pages: PdfPage[]; pageCount: number }> => {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
  }).promise;
  try {
    const pages: PdfPage[] = [];
    const count = Math.min(pdf.numPages, MAX_PDF_PAGES);
    for (let number = 1; number <= count; number++) {
      onPage?.(number - 1, count);
      const page = await pdf.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: PAGE_RENDER_WIDTH / size.width,
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d")!;
      // PDFs without a background are white on paper
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport }).promise;
      // the picture in an SVG: the editor shows SVG pictures through its
      // dark theme filter, so in the dark theme the page is dark too, and
      // what's drawn over it (light there) shows
      const picture = await encodePage(canvas);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 ${canvas.width} ${canvas.height}"><image width="${canvas.width}" height="${canvas.height}" href="${picture}"/></svg>`;
      // frees the drawing's memory now, not when it's collected
      canvas.width = 0;
      canvas.height = 0;
      pages.push({
        file: {
          id: newFileId(),
          mimeType: "image/svg+xml",
          dataURL: (await blobToDataURL(
            new Blob([svg], { type: "image/svg+xml" }),
          )) as BinaryFileData["dataURL"],
          created: Date.now(),
        },
        width: size.width,
        height: size.height,
        text: await readPageText(page).catch(() => ""),
      });
      page.cleanup();
      await nextFrame();
    }
    onPage?.(count, count);
    return { pages, pageCount: pdf.numPages };
  } finally {
    pdf.destroy();
  }
};

export { newFileId };
