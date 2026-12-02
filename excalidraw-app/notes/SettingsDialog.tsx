import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { downloadIcon, uploadIcon } from "./icons";
import { ApiError, databaseApi } from "./notesApi";

import "./SettingsDialog.scss";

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
 * The app's settings, opened from the gallery: for now, exporting all the
 * notes as a backup file (the SQLite database) and importing one, e.g. on
 * another computer. Importing replaces every note, after the server saved a
 * backup of them.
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
