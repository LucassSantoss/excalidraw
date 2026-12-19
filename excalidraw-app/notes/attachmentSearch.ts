/**
 * Finding notes by the text inside their attachments (formatted text cards
 * and PDF pages, which are pictures on the canvas): how a search result says
 * where it was found, and opening the note there.
 */
import type { SearchResult } from "./notesApi";

type Attachment = NonNullable<SearchResult["attachment"]>;

/** where in the note it was found: "Cartão · Compras" or "lista.pdf · p. 2" */
export const describeAttachment = (attachment: Attachment) => {
  if (attachment.kind === "card") {
    return attachment.name ? `Cartão · ${attachment.name}` : "Cartão de texto";
  }
  const name = attachment.name ?? "PDF";
  return attachment.page ? `${name} · p. ${attachment.page}` : name;
};

/** says where it was found, once the note is open */
export const describeFoundAt = (attachment: Attachment) =>
  attachment.kind === "card"
    ? attachment.name
      ? `Achado no cartão "${attachment.name}"`
      : "Achado no cartão de texto"
    : attachment.page
    ? `Achado na página ${attachment.page} de ${attachment.name ?? "PDF"}`
    : `Achado em ${attachment.name ?? "PDF"}`;

const normalizeChar = (char: string) =>
  char
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/**
 * `text` split into the parts matching a word of `query` (regardless of case
 * and accents) and the others, to highlight the matches
 */
export const splitByQuery = (
  text: string,
  query: string,
): { text: string; match: boolean }[] => {
  const words = normalizeChar(query).split(/\s+/).filter(Boolean);
  if (!words.length) {
    return [{ text, match: false }];
  }
  const chars = [...text];
  const normalized = chars.map(normalizeChar);
  const flat = normalized.join("");
  // the character each position of `flat` comes from
  const owner: number[] = [];
  normalized.forEach((part, index) => {
    for (let i = 0; i < part.length; i++) {
      owner.push(index);
    }
  });
  const matched = new Array<boolean>(chars.length).fill(false);
  for (const word of words) {
    let from = 0;
    for (;;) {
      const index = flat.indexOf(word, from);
      if (index === -1) {
        break;
      }
      for (let i = index; i < index + word.length; i++) {
        matched[owner[i]] = true;
      }
      from = index + word.length;
    }
  }
  const parts: { text: string; match: boolean }[] = [];
  chars.forEach((char, index) => {
    const last = parts[parts.length - 1];
    if (last && last.match === matched[index]) {
      last.text += char;
    } else {
      parts.push({ text: char, match: matched[index] });
    }
  });
  return parts;
};

// the note just opened from a result found in an attachment: it shows that
// attachment once it's open
let pendingFocus: {
  noteId: string;
  attachment: Attachment;
} | null = null;

const listeners = new Set<() => void>();

export const setOpenedAtAttachment = (
  noteId: string,
  attachment: Attachment,
) => {
  pendingFocus = { noteId, attachment };
  // the note may be open already (searched from inside it)
  listeners.forEach((listener) => listener());
};

/** called when a result is opened at an attachment */
export const onOpenedAtAttachment = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** the attachment to show in the note just opened, once */
export const takeOpenedAtAttachment = (noteId: string) => {
  const focus = pendingFocus;
  pendingFocus = null;
  return focus?.noteId === noteId ? focus.attachment : null;
};
