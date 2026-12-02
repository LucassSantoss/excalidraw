import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { downloadIcon, uploadIcon } from "./icons";
import { ApiError, databaseApi } from "./notesApi";
import {
  checkShortcut,
  formatShortcut,
  getDefaultSearchShortcut,
  isDefaultSearchShortcut,
  setSearchShortcut,
  SHORTCUT_RECORDER_ATTRIBUTE,
  shortcutFromEvent,
  useSearchShortcut,
} from "./searchShortcut";

import "./SettingsDialog.scss";

import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import type { DatabaseSummary } from "./notesApi";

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

/**
 * The shortcut opening the quick search: click, then press the new one (Esc
 * cancels). Saved at once, on this computer.
 */
const SearchShortcutSection = () => {
  const shortcut = useSearchShortcut();
  const [isRecording, setIsRecording] = useState(false);
  // the modifiers held while recording, shown until a key completes them
  const [pressed, setPressed] = useState("");
  const [message, setMessage] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);

  const stopRecording = () => {
    setIsRecording(false);
    setPressed("");
  };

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
    const recorded = shortcutFromEvent(native);
    if (!recorded) {
      setMessage({
        text: "Use uma letra, um número, um símbolo ou uma tecla F.",
        isError: true,
      });
      return;
    }
    if (recorded.code === null) {
      setPressed(formatShortcut(recorded));
      return;
    }
    const newShortcut = { ...recorded, code: recorded.code };
    const check = checkShortcut(newShortcut);
    stopRecording();
    if (!check.valid) {
      setMessage({ text: check.error, isError: true });
      return;
    }
    setSearchShortcut(
      isDefaultSearchShortcut(newShortcut) ? null : newShortcut,
    );
    setMessage({
      text: `Atalho salvo: ${formatShortcut(newShortcut)}.${
        check.warning ? ` ${check.warning}` : ""
      }`,
    });
  };

  const defaultLabel = formatShortcut(getDefaultSearchShortcut());

  return (
    <section className="notes-settings__section">
      <h3>Atalho da busca</h3>
      <p>
        Abre a busca em todas as notas, da galeria ou de dentro de uma nota.
      </p>
      <div className="notes-settings__buttons">
        <button
          type="button"
          className={clsx("notes-settings__shortcut", {
            "notes-settings__shortcut--recording": isRecording,
          })}
          {...{ [SHORTCUT_RECORDER_ATTRIBUTE]: "" }}
          aria-label={
            isRecording
              ? "Pressione o novo atalho da busca (Esc cancela)"
              : `Atalho da busca: ${formatShortcut(
                  shortcut,
                )}. Clique para alterar`
          }
          title={
            isRecording ? "Esc cancela" : "Clique e pressione o novo atalho"
          }
          onClick={() => {
            if (isRecording) {
              stopRecording();
            } else {
              setMessage(null);
              setIsRecording(true);
            }
          }}
          onKeyDown={onKeyDown}
          onBlur={stopRecording}
        >
          {isRecording ? (
            <span>
              {pressed ? <kbd>{pressed}</kbd> : "Pressione o atalho…"}
            </span>
          ) : (
            <>
              <kbd>{formatShortcut(shortcut)}</kbd>
              <span>Alterar</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            setSearchShortcut(null);
            setMessage({ text: `Atalho restaurado: ${defaultLabel}.` });
          }}
          disabled={isDefaultSearchShortcut(shortcut)}
        >
          Voltar ao padrão ({defaultLabel})
        </button>
      </div>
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
  );
};

type View =
  | { type: "main" }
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
  onClose,
  onImported,
}: {
  onClose: () => void;
  /** the notes were replaced: refresh what's shown */
  onImported: () => void;
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View>({ type: "main" });
  const [busy, setBusy] = useState<"export" | "inspect" | null>(null);
  const [message, setMessage] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);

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
        // Escape: let React unmount the dialog instead of the browser
        event.preventDefault();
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
          <SearchShortcutSection />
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
