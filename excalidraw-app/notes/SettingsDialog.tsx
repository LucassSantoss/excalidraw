import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { useHandleAppTheme } from "../useHandleAppTheme";

import {
  BACKLINKS_ACTION,
  getDefaultBacklinksShortcut,
  setBacklinksShortcut,
  useBacklinksShortcut,
} from "./backlinksShortcut";
import {
  deviceDesktopIcon,
  downloadIcon,
  moonIcon,
  sunIcon,
  uploadIcon,
} from "./icons";
import {
  checkNavigationShortcut,
  describeConflict,
  describeNavigationShortcut,
  findShortcutConflict,
  formatNavigationShortcut,
  getDefaultNavigationShortcut,
  getSideMouseButtonForKey,
  getSideMouseButtonFromApp,
  isDefaultNavigationShortcut,
  isMouseShortcut,
  isSideMouseButton,
  NAVIGATION_ACTIONS,
  setNavigationShortcut,
  SIDE_MOUSE_BUTTON_EVENT,
  useNavigationShortcut,
} from "./navigationShortcuts";
import { ApiError, databaseApi } from "./notesApi";
import { setDailyTemplateId, useDailyTemplateId } from "./noteTemplates";
import {
  checkShortcut,
  formatShortcut,
  getDefaultSearchShortcut,
  isSameShortcut,
  setRecordingShortcut,
  setSearchShortcut,
  SHORTCUT_RECORDER_ATTRIBUTE,
  shortcutFromEvent,
  useSearchShortcut,
} from "./searchShortcut";

import { TrashSection, TrashView } from "./TrashView";

import "./SettingsDialog.scss";

import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";

import type {
  NavigationAction,
  NavigationShortcut,
  SideMouseButton,
} from "./navigationShortcuts";
import type { AppTheme } from "../useHandleAppTheme";
import type { DatabaseSummary, NoteSummary } from "./notesApi";
import type { Shortcut } from "./searchShortcut";

const pluralize = (count: number, singular: string, plural: string) =>
  `${count} ${count === 1 ? singular : plural}`;

/** e.g. "12 notas e 3 pastas", "1 nota" */
export const describeSummary = ({ noteCount, folderCount }: DatabaseSummary) =>
  folderCount
    ? `${pluralize(noteCount, "nota", "notas")} e ${pluralize(
        folderCount,
        "pasta",
        "pastas",
      )}`
    : pluralize(noteCount, "nota", "notas");

const getImportErrorMessage = (error: unknown) => {
  if (error instanceof ApiError && error.status === 400) {
    return "Esse arquivo não é um backup do Excalidraw Notes (ou está corrompido). Nenhuma nota foi alterada.";
  }
  if (error instanceof ApiError && error.status === 413) {
    return "O arquivo é grande demais para importar. Nenhuma nota foi alterada.";
  }
  return `Não foi possível importar o backup: ${
    (error as Error).message
  }. Nenhuma nota foi alterada.`;
};

/** saves a blob through the browser (the macOS app asks where) */
const saveBlob = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // after the download started
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

type Message = { text: string; isError?: boolean };

const StatusMessage = ({ message }: { message: Message | null }) =>
  message && (
    <p
      role="status"
      className={clsx("notes-settings__message", {
        "notes-settings__message--error": message.isError,
      })}
    >
      {message.text}
    </p>
  );

/**
 * Shows a shortcut; click, then press the new one (Esc cancels). With
 * `acceptsMouse`, a side button of the mouse can be the shortcut too.
 */
const ShortcutRecorder = ({
  label,
  idleLabel,
  recordingLabel,
  title,
  placeholder,
  acceptsMouse,
  onRecord,
  onMessage,
}: {
  /** the current shortcut */
  label: string;
  /** for screen readers, while showing the shortcut */
  idleLabel: string;
  /** for screen readers, while recording */
  recordingLabel: string;
  title: string;
  placeholder: string;
  acceptsMouse: boolean;
  onRecord: (shortcut: NavigationShortcut) => void;
  onMessage: (message: Message | null) => void;
}) => {
  const [isRecording, setIsRecording] = useState(false);
  // the modifiers held while recording, shown until a key completes them
  const [pressed, setPressed] = useState("");

  const stopRecording = () => {
    setIsRecording(false);
    setPressed("");
  };

  // the app's shortcuts (and the mouse going back) wait meanwhile
  useEffect(() => {
    if (!isRecording) {
      return;
    }
    setRecordingShortcut(true);
    return () => setRecordingShortcut(false);
  }, [isRecording]);

  // the mouse's side buttons, wherever the mouse is
  const onRecordRef = useRef(onRecord);
  onRecordRef.current = onRecord;
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  useEffect(() => {
    if (!isRecording) {
      return;
    }
    const record = (button: SideMouseButton) => {
      if (acceptsMouse) {
        setIsRecording(false);
        setPressed("");
        onRecordRef.current({ mouseButton: button });
      } else {
        onMessageRef.current({
          text: "Este atalho só pode ser do teclado.",
          isError: true,
        });
      }
    };
    const onMouse = (event: MouseEvent) => {
      if (!isSideMouseButton(event.button)) {
        return;
      }
      event.stopPropagation();
      if (!event.type.startsWith("pointer")) {
        // not on the pointer events: that would stop `mouseup`
        event.preventDefault();
      }
      if (event.type === "mouseup") {
        record(event.button);
      }
    };
    // turned into a swipe by a mouse app (Mac Mouse Fix…) on the Mac
    const onSideButtonFromApp = (event: Event) => {
      const button = getSideMouseButtonFromApp(event);
      if (button !== null) {
        record(button);
      }
    };
    window.addEventListener(SIDE_MOUSE_BUTTON_EVENT, onSideButtonFromApp);
    const types = [
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "auxclick",
    ] as const;
    for (const type of types) {
      window.addEventListener(type, onMouse, { capture: true });
    }
    return () => {
      for (const type of types) {
        window.removeEventListener(type, onMouse, { capture: true });
      }
      window.removeEventListener(SIDE_MOUSE_BUTTON_EVENT, onSideButtonFromApp);
    };
  }, [isRecording, acceptsMouse]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!isRecording) {
      return;
    }
    const native = event.nativeEvent;
    const noModifier =
      !native.metaKey && !native.ctrlKey && !native.altKey && !native.shiftKey;
    if (native.key === "Tab" && noModifier) {
      // leaves the field (and with it, the recording)
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (native.key === "Escape" && noModifier) {
      stopRecording();
      return;
    }
    // on the Mac, mouse apps send ⌘[ or ⌘] in place of the side buttons
    const sideButton = acceptsMouse ? getSideMouseButtonForKey(native) : null;
    if (sideButton !== null) {
      stopRecording();
      onRecord({ mouseButton: sideButton });
      return;
    }
    const recorded = shortcutFromEvent(native);
    if (!recorded) {
      onMessage({
        text: acceptsMouse
          ? "Use um botão lateral do mouse, ou uma letra, um número, um símbolo, uma seta ← → ou uma tecla F."
          : "Use uma letra, um número, um símbolo, uma seta ← → ou uma tecla F.",
        isError: true,
      });
      return;
    }
    if (recorded.code === null) {
      setPressed(formatShortcut(recorded));
      return;
    }
    stopRecording();
    onRecord({ ...recorded, code: recorded.code });
  };

  return (
    <button
      type="button"
      className={clsx("notes-settings__shortcut", {
        "notes-settings__shortcut--recording": isRecording,
      })}
      {...{ [SHORTCUT_RECORDER_ATTRIBUTE]: "" }}
      aria-label={isRecording ? recordingLabel : idleLabel}
      title={isRecording ? "Esc cancela" : title}
      onClick={() => {
        if (isRecording) {
          stopRecording();
        } else {
          onMessage(null);
          setIsRecording(true);
        }
      }}
      onKeyDown={onKeyDown}
      onBlur={stopRecording}
    >
      {isRecording ? (
        <span>{pressed ? <kbd>{pressed}</kbd> : placeholder}</span>
      ) : (
        <>
          <kbd>{label}</kbd>
          <span>Alterar</span>
        </>
      )}
    </button>
  );
};

const THEME_OPTIONS: { value: AppTheme; label: string; icon: ReactNode }[] = [
  { value: "light", label: "Claro", icon: sunIcon },
  { value: "dark", label: "Escuro", icon: moonIcon },
  { value: "system", label: "Sistema", icon: deviceDesktopIcon },
];

/** light, dark or following the system, for the gallery, search and notes */
const ThemeSection = () => {
  const { appTheme, setAppTheme } = useHandleAppTheme();
  return (
    <section className="notes-settings__section">
      <h3 id="notes-settings-theme">Tema</h3>
      <div
        className="notes-settings__segmented"
        role="radiogroup"
        aria-labelledby="notes-settings-theme"
      >
        {THEME_OPTIONS.map(({ value, label, icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={appTheme === value}
            className={clsx("notes-settings__segment", {
              "notes-settings__segment--active": appTheme === value,
            })}
            onClick={() => setAppTheme(value)}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>
      <p className="notes-settings__hint">
        {appTheme === "system"
          ? "Segue o modo claro ou escuro do sistema e muda junto com ele."
          : "Vale para a galeria, a busca e o editor das notas."}
      </p>
    </section>
  );
};

/** the template "Nota de hoje" creates the day's note from (or none) */
const DailyTemplateSection = ({
  templates,
}: {
  templates: readonly NoteSummary[];
}) => {
  const templateId = useDailyTemplateId();
  // a deleted (or moved out) template counts as none
  const value = templates.some((template) => template.id === templateId)
    ? templateId!
    : "";
  return (
    <section className="notes-settings__section">
      <h3>Nota de hoje</h3>
      <label className="notes-settings__buttons notes-settings__row">
        <span className="notes-settings__row-label">Modelo</span>
        {/* its own arrow, away from the edge (the native one hugs it) */}
        <span className="notes-settings__select-wrap">
          <select
            className="notes-settings__select"
            value={value}
            onChange={(event) => setDailyTemplateId(event.target.value || null)}
          >
            <option value="">Nenhum (nota em branco)</option>
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.title || "Sem título"}
              </option>
            ))}
          </select>
        </span>
      </label>
      <p className="notes-settings__hint">
        {templates.length
          ? "A nota do dia já nasce com o modelo escolhido. As notas de dias que já existem não mudam."
          : 'Você ainda não tem modelos. Abra uma nota e escolha "Salvar como modelo" no menu dela.'}
      </p>
    </section>
  );
};

/** the shortcut sections share one message, shown in the one it's about */
type SectionMessage = Message & {
  section: "search" | "backlinks" | "navigation";
};

type SectionProps = {
  message: SectionMessage | null;
  onMessage: (message: SectionMessage | null) => void;
};

/**
 * A keyboard shortcut of one of the app's actions (the search, the notes
 * that mention the note). Saved at once, on this computer.
 */
const KeyboardShortcutSection = ({
  section,
  title,
  description,
  name,
  action,
  shortcut,
  defaultShortcut,
  save,
  message: sectionMessage,
  onMessage,
}: SectionProps & {
  section: "search" | "backlinks";
  title: string;
  description: string;
  /** e.g. "da busca" */
  name: string;
  /** what it does, for the warnings of `checkShortcut` */
  action: string;
  shortcut: Shortcut;
  defaultShortcut: Shortcut;
  /** `null` restores the default */
  save: (shortcut: Shortcut | null) => void;
}) => {
  const message = sectionMessage?.section === section ? sectionMessage : null;
  const setMessage = (message: Message | null) =>
    onMessage(message && { ...message, section });
  const isDefault = isSameShortcut(shortcut, defaultShortcut);

  const onRecord = (newShortcut: NavigationShortcut) => {
    if (isMouseShortcut(newShortcut)) {
      return;
    }
    const check = checkShortcut(newShortcut, undefined, action);
    if (!check.valid) {
      setMessage({ text: check.error, isError: true });
      return;
    }
    const conflict = findShortcutConflict(newShortcut, section);
    if (conflict) {
      setMessage({
        text: describeConflict(newShortcut, conflict),
        isError: true,
      });
      return;
    }
    save(isSameShortcut(newShortcut, defaultShortcut) ? null : newShortcut);
    setMessage({
      text: `Atalho salvo: ${formatShortcut(newShortcut)}.${
        check.warning ? ` ${check.warning}` : ""
      }`,
    });
  };

  const defaultLabel = formatShortcut(defaultShortcut);

  return (
    <section className="notes-settings__section">
      <h3>{title}</h3>
      <p>{description}</p>
      <div className="notes-settings__buttons">
        <ShortcutRecorder
          label={formatShortcut(shortcut)}
          idleLabel={`Atalho ${name}: ${formatShortcut(
            shortcut,
          )}. Clique para alterar`}
          recordingLabel={`Pressione o novo atalho ${name} (Esc cancela)`}
          title="Clique e pressione o novo atalho"
          placeholder="Pressione o atalho…"
          acceptsMouse={false}
          onRecord={onRecord}
          onMessage={setMessage}
        />
        <button
          type="button"
          onClick={() => {
            const conflict = findShortcutConflict(defaultShortcut, section);
            if (conflict) {
              setMessage({
                text: describeConflict(defaultShortcut, conflict),
                isError: true,
              });
              return;
            }
            save(null);
            setMessage({ text: `Atalho restaurado: ${defaultLabel}.` });
          }}
          disabled={isDefault}
        >
          Voltar ao padrão ({defaultLabel})
        </button>
      </div>
      <StatusMessage message={message} />
    </section>
  );
};

/** the shortcut opening the quick search */
const SearchShortcutSection = (props: SectionProps) => (
  <KeyboardShortcutSection
    {...props}
    section="search"
    title="Atalho da busca"
    description="Abre a busca em todas as notas, da galeria ou de dentro de uma nota."
    name="da busca"
    action="abre a busca de notas"
    shortcut={useSearchShortcut()}
    defaultShortcut={getDefaultSearchShortcut()}
    save={setSearchShortcut}
  />
);

/** the shortcut listing the notes that mention the open note */
const BacklinksShortcutSection = (props: SectionProps) => (
  <KeyboardShortcutSection
    {...props}
    section="backlinks"
    title="Notas que citam esta"
    description="Dentro de uma nota, mostra as notas que a citam com @ e abre uma delas. Voltar traz de volta para cá."
    name="das notas que citam esta"
    action={BACKLINKS_ACTION}
    shortcut={useBacklinksShortcut()}
    defaultShortcut={getDefaultBacklinksShortcut()}
    save={setBacklinksShortcut}
  />
);

const NAVIGATION_LABELS: Record<NavigationAction, string> = {
  back: "Voltar",
  forward: "Avançar",
};

/**
 * Going back to the previous note and forward again: the mouse's side
 * buttons by default, or other keys. Saved at once, on this computer.
 */
const NavigationShortcutsSection = ({
  message: sectionMessage,
  onMessage,
}: SectionProps) => {
  const shortcuts = {
    back: useNavigationShortcut("back"),
    forward: useNavigationShortcut("forward"),
  };
  const message =
    sectionMessage?.section === "navigation" ? sectionMessage : null;
  const setMessage = (message: Message | null) =>
    onMessage(message && { ...message, section: "navigation" });

  const save = (
    action: NavigationAction,
    newShortcut: NavigationShortcut,
    isReset = false,
  ) => {
    const check = checkNavigationShortcut(action, newShortcut);
    if (!check.valid) {
      setMessage({ text: check.error, isError: true });
      return;
    }
    const conflict = findShortcutConflict(newShortcut, action);
    if (conflict === "search" || conflict === "backlinks") {
      setMessage({
        text: describeConflict(newShortcut, conflict),
        isError: true,
      });
      return;
    }
    let swapped = "";
    if (conflict) {
      // the other one takes this one's place: e.g. swapping the side buttons
      const previous = shortcuts[action];
      setNavigationShortcut(conflict, previous);
      swapped = ` ${
        NAVIGATION_LABELS[conflict]
      } ficou com ${formatNavigationShortcut(previous)}.`;
    }
    setNavigationShortcut(action, newShortcut);
    const label = formatNavigationShortcut(newShortcut);
    setMessage({
      text: `${
        isReset
          ? `Atalho de ${NAVIGATION_LABELS[action].toLowerCase()} restaurado`
          : `Atalho de ${NAVIGATION_LABELS[action].toLowerCase()} salvo`
      }: ${label}.${swapped}${
        check.valid && check.warning ? ` ${check.warning}` : ""
      }`,
    });
  };

  return (
    <section className="notes-settings__section">
      <h3>Voltar e avançar entre notas</h3>
      <p>
        Volta para a nota (ou a tela) anterior e avança de novo, como num
        navegador. Pode ser um atalho do teclado ou um botão lateral do mouse.
      </p>
      {NAVIGATION_ACTIONS.map((action) => {
        const shortcut = shortcuts[action];
        const name = NAVIGATION_LABELS[action].toLowerCase();
        const defaultShortcut = getDefaultNavigationShortcut(action);
        return (
          <div
            key={action}
            className="notes-settings__buttons notes-settings__row"
          >
            <span className="notes-settings__row-label">
              {NAVIGATION_LABELS[action]}
            </span>
            <ShortcutRecorder
              label={formatNavigationShortcut(shortcut)}
              idleLabel={`Atalho de ${name}: ${describeNavigationShortcut(
                shortcut,
              )}. Clique para alterar`}
              recordingLabel={`Pressione o novo atalho de ${name}: um botão lateral do mouse ou um atalho do teclado (Esc cancela)`}
              title="Clique e pressione um botão lateral do mouse ou um atalho do teclado"
              placeholder="Pressione um botão ou atalho…"
              acceptsMouse
              onRecord={(newShortcut) => save(action, newShortcut)}
              onMessage={setMessage}
            />
            <button
              type="button"
              aria-label={`Voltar ao padrão do atalho de ${name} (${formatNavigationShortcut(
                defaultShortcut,
              )})`}
              onClick={() => save(action, defaultShortcut, true)}
              disabled={isDefaultNavigationShortcut(action, shortcut)}
            >
              Voltar ao padrão
            </button>
          </div>
        );
      })}
      <StatusMessage message={message} />
    </section>
  );
};

type View =
  | { type: "main" }
  | { type: "trash" }
  | {
      type: "confirm";
      file: File;
      imported: DatabaseSummary;
      current: DatabaseSummary;
    }
  | { type: "importing" }
  | { type: "done"; imported: DatabaseSummary; backupFile: string };

/**
 * The app's settings, opened from the gallery: the quick search's shortcut,
 * and exporting all the notes as a backup file (the SQLite database) and
 * importing one, e.g. on another computer. Importing replaces every note,
 * after the server saved a backup of them.
 */
export const SettingsDialog = ({
  templates = [],
  onClose,
  onImported,
  onRestored,
}: {
  /** the notes of "Modelos", for the daily note's template */
  templates?: readonly NoteSummary[];
  onClose: () => void;
  /** the notes were replaced: refresh what's shown */
  onImported: () => void;
  /** a note came back from the trash: refresh what's shown */
  onRestored?: () => void;
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View>({ type: "main" });
  const [busy, setBusy] = useState<"export" | "inspect" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [shortcutMessage, setShortcutMessage] = useState<SectionMessage | null>(
    null,
  );

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  const isImporting = view.type === "importing";
  const close = () => {
    // the import can't be stopped once started
    if (!isImporting) {
      onClose();
    }
  };

  const exportDatabase = async () => {
    setBusy("export");
    setMessage(null);
    try {
      const { blob, fileName } = await databaseApi.export();
      saveBlob(blob, fileName);
      setMessage({ text: `Backup gerado: ${fileName}` });
    } catch (error) {
      setMessage({
        text: `Não foi possível exportar: ${(error as Error).message}`,
        isError: true,
      });
    } finally {
      setBusy(null);
    }
  };

  const inspectFile = async (file: File) => {
    setBusy("inspect");
    setMessage(null);
    try {
      const { imported, current } = await databaseApi.inspect(file);
      setView({ type: "confirm", file, imported, current });
    } catch (error) {
      setMessage({ text: getImportErrorMessage(error), isError: true });
    } finally {
      setBusy(null);
    }
  };

  const importFile = async (file: File) => {
    setView({ type: "importing" });
    try {
      const { imported, backupFile } = await databaseApi.import(file);
      setView({ type: "done", imported, backupFile });
      onImported();
    } catch (error) {
      setView({ type: "main" });
      setMessage({ text: getImportErrorMessage(error), isError: true });
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="notes-dialog notes-settings"
      aria-label="Configurações"
      onCancel={(event) => {
        // Escape: let React unmount the dialog instead of the browser (in
        // the trash, it goes back to the settings)
        event.preventDefault();
        if (view.type === "trash") {
          setView({ type: "main" });
          return;
        }
        close();
      }}
      onClick={(event) => {
        // click on the backdrop
        if (event.target === dialogRef.current) {
          close();
        }
      }}
    >
      {view.type === "main" && (
        <>
          <h2>Configurações</h2>
          <ThemeSection />
          <DailyTemplateSection templates={templates} />
          <SearchShortcutSection
            message={shortcutMessage}
            onMessage={setShortcutMessage}
          />
          <BacklinksShortcutSection
            message={shortcutMessage}
            onMessage={setShortcutMessage}
          />
          <NavigationShortcutsSection
            message={shortcutMessage}
            onMessage={setShortcutMessage}
          />
          <TrashSection onOpen={() => setView({ type: "trash" })} />
          <section className="notes-settings__section">
            <h3>Backup das notas</h3>
            <p>
              Um arquivo com todas as notas, pastas, a biblioteca de formas e as
              cores padrão. Use para guardar uma cópia ou para levar as notas
              para outro computador.
            </p>
            <div className="notes-settings__buttons">
              <button
                type="button"
                onClick={exportDatabase}
                disabled={!!busy}
                title="Baixa o banco de dados (SQLite) com todas as notas"
              >
                {downloadIcon}
                {busy === "export" ? "Exportando…" : "Exportar notas"}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={!!busy}
                title="Carrega um backup exportado por este app"
              >
                {uploadIcon}
                {busy === "inspect" ? "Verificando…" : "Importar backup…"}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".db,.sqlite,.sqlite3,application/vnd.sqlite3,application/x-sqlite3"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  // the same file can be picked again
                  event.target.value = "";
                  if (file) {
                    inspectFile(file);
                  }
                }}
              />
            </div>
            <p className="notes-settings__hint">
              Importar substitui as notas deste computador pelas do arquivo.
              Antes, as notas atuais são salvas numa cópia de segurança.
            </p>
            {message && (
              <p
                role="status"
                className={clsx("notes-settings__message", {
                  "notes-settings__message--error": message.isError,
                })}
              >
                {message.text}
              </p>
            )}
          </section>
          <div className="notes-dialog__actions">
            <button type="button" onClick={close} autoFocus>
              Fechar
            </button>
          </div>
        </>
      )}

      {view.type === "trash" && (
        <TrashView
          onBack={() => setView({ type: "main" })}
          onChanged={() => onRestored?.()}
        />
      )}

      {view.type === "confirm" && (
        <>
          <h2>Substituir as notas deste computador?</h2>
          <p>
            O arquivo <strong>{view.file.name}</strong> tem{" "}
            {describeSummary(view.imported)}.{" "}
            {view.current.noteCount || view.current.folderCount
              ? `Ele substitui tudo o que está neste computador: ${describeSummary(
                  view.current,
                )}.`
              : "Este computador ainda não tem notas."}
          </p>
          <p className="notes-settings__hint">
            Antes de importar, as notas atuais são salvas numa cópia de
            segurança, que pode ser importada de volta.
          </p>
          <div className="notes-dialog__actions">
            <button
              type="button"
              onClick={() => setView({ type: "main" })}
              autoFocus
            >
              Cancelar
            </button>
            <button
              type="button"
              className="notes-dialog__confirm notes-dialog__confirm--danger"
              onClick={() => importFile(view.file)}
            >
              Substituir notas
            </button>
          </div>
        </>
      )}

      {view.type === "importing" && (
        <>
          <h2>Importando…</h2>
          <p>Salvando uma cópia das notas atuais e carregando o backup.</p>
        </>
      )}

      {view.type === "done" && (
        <>
          <h2>Backup importado</h2>
          <p>Importado: {describeSummary(view.imported)}.</p>
          <p className="notes-settings__hint">
            As notas que estavam aqui foram salvas em:
          </p>
          <code className="notes-settings__path">{view.backupFile}</code>
          <p className="notes-settings__hint">
            Para voltar a elas, importe esse arquivo.
          </p>
          <div className="notes-dialog__actions">
            <button
              type="button"
              className="notes-dialog__confirm"
              onClick={onClose}
              autoFocus
            >
              Fechar
            </button>
          </div>
        </>
      )}
    </dialog>
  );
};
