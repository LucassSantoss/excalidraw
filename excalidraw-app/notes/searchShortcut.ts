import { isDarwin } from "@excalidraw/common";
import { useSyncExternalStore } from "react";

/**
 * The keyboard shortcut opening the quick search (Cmd+O on macOS, Ctrl+O
 * elsewhere by default), which the user can change in the settings. It is
 * kept per computer, in localStorage, like the theme and the language.
 *
 * A shortcut is the physical key (`KeyboardEvent.code`, so that Shift or
 * Option don't change it: Option+P types "π" on macOS) and the modifiers held.
 */
export type Shortcut = {
  code: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
};

export const SEARCH_SHORTCUT_STORAGE_KEY = "excalidraw-notes-search-shortcut";

/** the "command" modifier: Cmd on macOS, Ctrl elsewhere */
export const withCmd = (
  code: string,
  { alt = false, shift = false, ctrl = false } = {},
  isMac = isDarwin,
): Shortcut => ({
  code,
  meta: isMac,
  ctrl: !isMac || ctrl,
  alt,
  shift,
});

export const getDefaultSearchShortcut = (isMac = isDarwin) =>
  withCmd("KeyO", {}, isMac);

// ----------------------------------------------------------------------------
// keys

const KEY_LABELS: Record<string, string> = {
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Comma: ",",
  Period: ".",
  Slash: "/",
  IntlBackslash: "§",
  // e.g. ⌘← / ⌘→ to go back and forward between notes
  ArrowLeft: "←",
  ArrowRight: "→",
};

const FUNCTION_KEY = /^F([1-9]|1[0-2])$/;

/** the label of a key that can be part of a shortcut, `null` for the others */
const getKeyLabel = (code: string) => {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) {
    return letter[1];
  }
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (digit) {
    return digit[1];
  }
  if (FUNCTION_KEY.test(code)) {
    return code;
  }
  return KEY_LABELS[code] ?? null;
};

const MODIFIER_CODES = new Set([
  "MetaLeft",
  "MetaRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
  "CapsLock",
  "Fn",
]);

/** e.g. "⌘P", "⇧⌘F" on macOS; "Ctrl+P", "Ctrl+Shift+F" elsewhere */
export const formatShortcut = (
  shortcut: Omit<Shortcut, "code"> & { code: string | null },
  isMac = isDarwin,
) => {
  const key = shortcut.code ? getKeyLabel(shortcut.code) ?? "" : "";
  if (isMac) {
    return `${shortcut.ctrl ? "⌃" : ""}${shortcut.alt ? "⌥" : ""}${
      shortcut.shift ? "⇧" : ""
    }${shortcut.meta ? "⌘" : ""}${key}`;
  }
  return [
    shortcut.ctrl && "Ctrl",
    shortcut.meta && "Win",
    shortcut.alt && "Alt",
    shortcut.shift && "Shift",
    key,
  ]
    .filter(Boolean)
    .join("+");
};

const getModifiers = (event: KeyboardEvent) => ({
  meta: event.metaKey,
  ctrl: event.ctrlKey,
  alt: event.altKey,
  shift: event.shiftKey,
});

/**
 * The shortcut being pressed: the modifiers alone while only modifiers are
 * held (`code: null`), `null` for a key that can't be part of a shortcut
 * (Enter, arrows, Tab…).
 */
export const shortcutFromEvent = (
  event: KeyboardEvent,
): (Omit<Shortcut, "code"> & { code: string | null }) | null => {
  if (MODIFIER_CODES.has(event.code)) {
    return { code: null, ...getModifiers(event) };
  }
  if (getKeyLabel(event.code) === null) {
    return null;
  }
  return { code: event.code, ...getModifiers(event) };
};

const normalizeCode = (code: string) => code.replace(/^Numpad/, "Digit");

export const isSameShortcut = (a: Shortcut, b: Shortcut) =>
  normalizeCode(a.code) === normalizeCode(b.code) &&
  a.meta === b.meta &&
  a.ctrl === b.ctrl &&
  a.alt === b.alt &&
  a.shift === b.shift;

export const matchesShortcut = (event: KeyboardEvent, shortcut: Shortcut) =>
  isSameShortcut({ code: event.code, ...getModifiers(event) }, shortcut);

// ----------------------------------------------------------------------------
// validation

type ShortcutRule = { shortcut: Shortcut; label: string };

const letterOrKey = (key: string) =>
  /^[A-Z]$/.test(key) ? `Key${key}` : /^[0-9]$/.test(key) ? `Digit${key}` : key;

const cmd = (
  key: string,
  label: string,
  options?: { alt?: boolean; shift?: boolean; ctrl?: boolean },
  isMac = isDarwin,
): ShortcutRule => ({
  shortcut: withCmd(letterOrKey(key), options, isMac),
  label,
});

/**
 * Shortcuts that can't be used: the system or the app handles them before
 * the page (quitting, closing the window…), or they're needed to edit text.
 */
const getReservedShortcuts = (isMac: boolean): ShortcutRule[] => {
  const c = (
    key: string,
    label: string,
    options?: { alt?: boolean; shift?: boolean; ctrl?: boolean },
  ) => cmd(key, label, options, isMac);
  const rules = [
    c("C", "copiar"),
    c("V", "colar"),
    c("X", "recortar"),
    c("A", "selecionar tudo"),
    c("Z", "desfazer"),
    c("Z", "refazer", { shift: true }),
    c("Q", "sair do app"),
    c("W", "fechar a janela"),
    c("R", "recarregar a janela"),
    c("R", "recarregar a janela", { shift: true }),
    c("Minus", "diminuir o zoom da janela"),
    c("Equal", "aumentar o zoom da janela"),
    c("0", "zoom original da janela"),
  ];
  if (isMac) {
    rules.push(
      c("I", "ferramentas de desenvolvedor", { alt: true }),
      c("H", "ocultar o app"),
      c("H", "ocultar os outros apps", { alt: true }),
      c("M", "minimizar a janela"),
      c("F", "tela cheia", { ctrl: true }),
      c("Q", "bloquear a tela", { ctrl: true }),
      c("Backquote", "trocar de janela"),
      c("3", "capturar a tela", { shift: true }),
      c("4", "capturar parte da tela", { shift: true }),
      c("5", "capturar a tela", { shift: true }),
    );
  } else {
    rules.push(
      c("Y", "refazer"),
      c("I", "ferramentas de desenvolvedor", { shift: true }),
      {
        shortcut: {
          code: "F4",
          meta: false,
          ctrl: false,
          alt: true,
          shift: false,
        },
        label: "fechar a janela",
      },
      {
        shortcut: {
          code: "F11",
          meta: false,
          ctrl: false,
          alt: false,
          shift: false,
        },
        label: "tela cheia",
      },
    );
  }
  return rules;
};

/** the editor's shortcuts: they still work, but the search takes their place */
const getEditorShortcuts = (isMac: boolean): ShortcutRule[] => {
  const c = (
    key: string,
    label: string,
    options?: { alt?: boolean; shift?: boolean; ctrl?: boolean },
  ) => cmd(key, label, options, isMac);
  const plain = (
    code: string,
    label: string,
    { alt = false, shift = false } = {},
  ): ShortcutRule => ({
    shortcut: { code, meta: false, ctrl: false, alt, shift },
    label,
  });
  return [
    c("F", "buscar no desenho"),
    c("S", "salvar em arquivo"),
    c("D", "duplicar"),
    c("G", "agrupar"),
    c("G", "desagrupar", { shift: true }),
    c("K", "adicionar link"),
    c("Slash", "paleta de comandos"),
    c("P", "paleta de comandos", { shift: true }),
    c("E", "exportar imagem", { shift: true }),
    c("L", "travar o elemento", { shift: true }),
    c("Quote", "mostrar a grade"),
    c("BracketLeft", "enviar para trás"),
    c("BracketRight", "trazer para a frente"),
    c(
      "BracketLeft",
      "enviar para o fundo",
      isMac ? { alt: true } : { shift: true },
    ),
    c(
      "BracketRight",
      "trazer para o topo",
      isMac ? { alt: true } : { shift: true },
    ),
    c("C", "copiar estilos", { alt: true }),
    c("V", "colar estilos", { alt: true }),
    c("V", "colar como texto", { shift: true }),
    plain("KeyZ", "modo zen", { alt: true }),
    plain("KeyS", "encaixar nos objetos", { alt: true }),
    plain("Slash", "estatísticas", { alt: true }),
    plain("KeyR", "modo de visualização", { alt: true }),
    plain("KeyD", "tema escuro", { alt: true, shift: true }),
    plain("KeyC", "copiar como PNG", { alt: true, shift: true }),
    c("ArrowLeft", "criar um fluxograma à esquerda"),
    c("ArrowRight", "criar um fluxograma à direita"),
    c("ArrowLeft", "alinhar à esquerda", { shift: true }),
    c("ArrowRight", "alinhar à direita", { shift: true }),
    plain("ArrowLeft", "andar pelo fluxograma", { alt: true }),
    plain("ArrowRight", "andar pelo fluxograma", { alt: true }),
  ];
};

export type ShortcutCheck =
  | { valid: true; warning?: string }
  | { valid: false; error: string };

/**
 * Whether the shortcut can be used for one of the app's actions: `action`
 * says what it does then, e.g. "abre a busca de notas".
 */
export const checkShortcut = (
  shortcut: Shortcut,
  isMac = isDarwin,
  action = "abre a busca de notas",
): ShortcutCheck => {
  const label = formatShortcut(shortcut, isMac);
  const hasModifier = shortcut.meta || shortcut.ctrl || shortcut.alt;
  if (!hasModifier && !FUNCTION_KEY.test(shortcut.code)) {
    return {
      valid: false,
      error: `Use ${
        isMac ? "⌘, ⌃ ou ⌥" : "Ctrl ou Alt"
      } junto com a tecla (só uma tecla F pode ficar sozinha), para não atrapalhar a digitação.`,
    };
  }
  const reserved = getReservedShortcuts(isMac).find((rule) =>
    isSameShortcut(rule.shortcut, shortcut),
  );
  if (reserved) {
    return {
      valid: false,
      error: `${label} já é usado para ${reserved.label}. Escolha outro atalho.`,
    };
  }
  const editor = getEditorShortcuts(isMac).find((rule) =>
    isSameShortcut(rule.shortcut, shortcut),
  );
  if (editor) {
    return {
      valid: true,
      warning: `No editor, ${label} era ${editor.label}: agora ele ${action}.`,
    };
  }
  return { valid: true };
};

// ----------------------------------------------------------------------------
// storage

export const isShortcut = (value: unknown): value is Shortcut => {
  const shortcut = value as Shortcut;
  return (
    !!shortcut &&
    typeof shortcut.code === "string" &&
    getKeyLabel(shortcut.code) !== null &&
    ["meta", "ctrl", "alt", "shift"].every(
      (key) => typeof shortcut[key as keyof Shortcut] === "boolean",
    )
  );
};

/**
 * A setting kept in localStorage (per computer), with a default, shared by
 * every component using it and kept in sync with the app's other windows.
 */
export const createStoredSetting = <T>({
  key,
  getDefault,
  parse,
}: {
  key: string;
  getDefault: () => T;
  /** the stored value, `null` if it's broken or can't be used anymore */
  parse: (value: unknown) => T | null;
}) => {
  let current: T | null = null;
  const listeners = new Set<() => void>();

  const read = (): T => {
    try {
      const stored = window.localStorage.getItem(key);
      if (stored) {
        const value = parse(JSON.parse(stored));
        if (value !== null) {
          return value;
        }
      }
    } catch {
      // no storage (private mode) or a broken value: the default
    }
    return getDefault();
  };

  const get = () => (current ??= read());

  /** saves the value (`null` restores the default) */
  const set = (value: T | null) => {
    try {
      if (value !== null) {
        window.localStorage.setItem(key, JSON.stringify(value));
      } else {
        window.localStorage.removeItem(key);
      }
    } catch {
      // kept for this session only
    }
    current = value ?? getDefault();
    listeners.forEach((listener) => listener());
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    // changed in another window of the app
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        current = null;
        listener();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  };

  return {
    get,
    set,
    subscribe,
    /** for tests */
    reset: () => {
      current = null;
    },
  };
};

const searchShortcutSetting = createStoredSetting<Shortcut>({
  key: SEARCH_SHORTCUT_STORAGE_KEY,
  getDefault: () => getDefaultSearchShortcut(),
  parse: (value) =>
    isShortcut(value) && checkShortcut(value).valid ? value : null,
});

export const getSearchShortcut = searchShortcutSetting.get;

/** saves the shortcut (`null` restores the default) */
export const setSearchShortcut = searchShortcutSetting.set;

export const useSearchShortcut = () =>
  useSyncExternalStore(searchShortcutSetting.subscribe, getSearchShortcut);

export const isDefaultSearchShortcut = (shortcut: Shortcut) =>
  isSameShortcut(shortcut, getDefaultSearchShortcut());

export const isSearchShortcutEvent = (event: KeyboardEvent) =>
  matchesShortcut(event, getSearchShortcut());

/** set on the shortcut recorder: the search shortcut doesn't fire inside it */
export const SHORTCUT_RECORDER_ATTRIBUTE = "data-shortcut-recorder";

// a shortcut is being recorded in the settings: the app's shortcuts (and the
// mouse buttons going back and forward) don't do anything meanwhile
let isRecording = false;
export const setRecordingShortcut = (recording: boolean) => {
  isRecording = recording;
};
export const isRecordingShortcut = () => isRecording;

/** for tests */
export const resetSearchShortcutCache = searchShortcutSetting.reset;
