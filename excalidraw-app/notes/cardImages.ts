/**
 * The pictures of a Markdown file made into a formatted text card
 * (`![what it shows](file.png)`): kept in the card, as `data:` URLs, so it
 * shows them wherever the note goes. Pictures on the web come through the
 * notes server (`/api/web-image`); the files next to the .md come when they
 * are dropped with it (the app can't read the disk by itself).
 */
import type { CardBlock } from "./formattedCard";

/** a picture is kept at most this wide (twice a card's usual width) */
const MAX_IMAGE_WIDTH = 1200;
const WEBP_QUALITY = 0.85;
/** an SVG picture is kept as it is, up to this size */
const MAX_SVG_BYTES = 1024 * 1024;

const blobToDataURL = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("not a picture"));
    image.src = url;
  });

type KeptImage = { src: string; width: number; height: number };

/** a picture as the card keeps it: no wider than it needs, WebP */
export const keepImage = async (blob: Blob): Promise<KeptImage> => {
  if (blob.type === "image/svg+xml" && blob.size <= MAX_SVG_BYTES) {
    const src = await blobToDataURL(blob);
    const image = await loadImage(src);
    return {
      src,
      width: image.naturalWidth || 300,
      height: image.naturalHeight || 150,
    };
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImage(url);
    const scale = Math.min(1, MAX_IMAGE_WIDTH / (image.naturalWidth || 1));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(image, 0, 0, width, height);
    let src = canvas.toDataURL("image/webp", WEBP_QUALITY);
    if (!src.startsWith("data:image/webp")) {
      src = canvas.toDataURL("image/png");
    }
    return { src, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
};

/** the name of a file in an address or a path (`imgs/mapa%201.png`) */
const fileName = (src: string) => {
  const name = src.split(/[?#]/)[0].split(/[\\/]/).pop() ?? "";
  try {
    return decodeURIComponent(name).toLowerCase();
  } catch {
    return name.toLowerCase();
  }
};

/** a picture on the web, through the notes server */
const fetchWebImage = async (url: string) => {
  const response = await fetch(
    `/api/web-image?url=${encodeURIComponent(url)}`,
    { headers: { "X-Notes-App": "1" } },
  );
  if (!response.ok) {
    throw new Error(`${response.status}`);
  }
  return response.blob();
};

/**
 * The card's blocks with their pictures kept in them where they were found:
 * `data:` URLs, pictures on the web and files dropped with the .md
 * (matched by name). The others stay as they were (shown as not found).
 */
export const resolveCardImages = async (
  blocks: CardBlock[],
  dropped: File[] = [],
): Promise<{ blocks: CardBlock[]; found: number; missing: number }> => {
  let found = 0;
  let missing = 0;
  const resolved = await Promise.all(
    blocks.map(async (block): Promise<CardBlock> => {
      if (block.type !== "image" || !block.src) {
        return block;
      }
      const src = block.src;
      try {
        let blob: Blob | null = null;
        if (/^data:image\//i.test(src)) {
          blob = await (await fetch(src)).blob();
        } else if (/^https?:\/\//i.test(src)) {
          blob = await fetchWebImage(src);
        } else {
          const name = fileName(src);
          blob =
            dropped.find((file) => file.name.toLowerCase() === name) ?? null;
        }
        if (!blob) {
          missing++;
          return block;
        }
        const kept = await keepImage(blob);
        found++;
        return {
          ...block,
          src: kept.src,
          imageWidth: kept.width,
          imageHeight: kept.height,
        };
      } catch (error) {
        console.warn("Couldn't keep a picture of the card", src, error);
        missing++;
        return block;
      }
    }),
  );
  return { blocks: resolved, found, missing };
};

export const isImageFile = (file: File) =>
  file.type.startsWith("image/") ||
  /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(file.name);
