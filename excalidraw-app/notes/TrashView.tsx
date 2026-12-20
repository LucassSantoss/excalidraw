import clsx from "clsx";
import { useCallback, useEffect, useState } from "react";

import { restoreIcon, trashIcon } from "./icons";
import { foldersApi, getFolderPaths, notesApi } from "./notesApi";

import type { TrashedNote } from "./notesApi";

const UNTITLED = "Sem título";

const deletedDateFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** how long a note stays in the trash (the server deletes it after that) */
const RETENTION_DAYS = 30;

/** e.g. "excluída em 20 de dez. · some em 29 dias" */
const describeDeleted = (note: TrashedNote, now: number) => {
  const daysLeft = Math.max(
    0,
    Math.ceil((note.deletedAt + RETENTION_DAYS * DAY_MS - now) / DAY_MS),
  );
  return `excluída em ${deletedDateFormatter.format(note.deletedAt)} · ${
    daysLeft <= 1 ? "some amanhã" : `some em ${daysLeft} dias`
  }`;
};

/** e.g. "3 notas", "1 nota", "vazia" */
export const describeTrashCount = (count: number) =>
  count === 0 ? "vazia" : count === 1 ? "1 nota" : `${count} notas`;

/**
 * "Lixeira" in the settings: the button that opens it (the gallery has no
 * button of its own for it)
 */
export const TrashSection = ({ onOpen }: { onOpen: () => void }) => (
  <section className="notes-settings__section">
    <h3>Lixeira</h3>
    <p>
      As notas excluídas ficam aqui por {RETENTION_DAYS} dias, e podem ser
      restauradas para a pasta onde estavam.
    </p>
    <div className="notes-settings__buttons">
      <button type="button" onClick={onOpen}>
        {trashIcon}
        Abrir lixeira
      </button>
    </div>
  </section>
);

/**
 * The trash, inside the settings: restore a note, delete it for good, or
 * empty the trash (both asked once more, inline)
 */
export const TrashView = ({
  onBack,
  onChanged,
}: {
  onBack: () => void;
  /** a note came back: refresh what's shown */
  onChanged: () => void;
}) => {
  const [notes, setNotes] = useState<TrashedNote[] | null>(null);
  const [folderPaths, setFolderPaths] = useState<Map<string, string>>(
    new Map(),
  );
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** a note (its id) or the whole trash ("all") about to go for good */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    () =>
      Promise.all([notesApi.trash(), foldersApi.list()])
        .then(([notes, folders]) => {
          setNotes(notes);
          setFolderPaths(getFolderPaths(folders));
        })
        .catch((error) => setError(error.message)),
    [],
  );

  useEffect(() => {
    load();
  }, [load]);

  const run = async (id: string, action: () => Promise<unknown>) => {
    setBusyId(id);
    setError(null);
    try {
      await action();
      await load();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusyId(null);
      setConfirming(null);
    }
  };

  const restore = (note: TrashedNote) =>
    run(note.id, async () => {
      const restored = await notesApi.restore(note.id);
      onChanged();
      setMessage(
        `"${restored.title || UNTITLED}" voltou para ${
          restored.folderId
            ? folderPaths.get(restored.folderId) ?? "a pasta dela"
            : "Minhas notas"
        }.`,
      );
    });

  const now = Date.now();

  return (
    <div className="notes-trash">
      <h2>
        {trashIcon}
        Lixeira
        {!!notes?.length && (
          <span className="notes-settings__count">
            {describeTrashCount(notes.length)}
          </span>
        )}
      </h2>
      <p className="notes-settings__hint">
        Cada nota fica aqui por {RETENTION_DAYS} dias depois de excluída e
        depois é apagada de vez.
      </p>

      {notes === null && !error && (
        <p className="notes-trash__empty">Carregando…</p>
      )}
      {notes?.length === 0 && (
        <p className="notes-trash__empty">A lixeira está vazia.</p>
      )}
      {!!notes?.length && (
        <ul className="notes-trash__list">
          {notes.map((note) => (
            <li
              key={note.id}
              className={clsx("notes-trash__item", {
                "notes-trash__item--busy": busyId === note.id,
              })}
            >
              <div className="notes-trash__thumbnail" aria-hidden="true">
                {note.hasThumbnail ? (
                  <img src={notesApi.thumbnailURL(note)} alt="" />
                ) : (
                  <span>Vazia</span>
                )}
              </div>
              <div className="notes-trash__meta">
                <span
                  className={clsx("notes-trash__title", {
                    "notes-trash__title--untitled": !note.title,
                  })}
                  title={note.title || UNTITLED}
                >
                  {note.title || UNTITLED}
                </span>
                <span className="notes-trash__detail">
                  {note.folderId
                    ? folderPaths.get(note.folderId) ?? "Minhas notas"
                    : "Minhas notas"}
                </span>
                <span className="notes-trash__detail notes-trash__detail--when">
                  {describeDeleted(note, now)}
                </span>
              </div>
              {confirming === note.id ? (
                <div className="notes-trash__actions">
                  <button type="button" onClick={() => setConfirming(null)}>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="notes-trash__danger"
                    disabled={!!busyId}
                    onClick={() =>
                      run(note.id, () => notesApi.removeForever(note.id))
                    }
                  >
                    Apagar de vez
                  </button>
                </div>
              ) : (
                <div className="notes-trash__actions">
                  <button
                    type="button"
                    disabled={!!busyId}
                    onClick={() => restore(note)}
                    title="Volta para a pasta onde estava"
                  >
                    {restoreIcon}
                    Restaurar
                  </button>
                  <button
                    type="button"
                    className="notes-trash__icon-button"
                    disabled={!!busyId}
                    onClick={() => {
                      setMessage(null);
                      setConfirming(note.id);
                    }}
                    title="Apagar de vez"
                    aria-label={`Apagar de vez ${note.title || UNTITLED}`}
                  >
                    {trashIcon}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {(message || error) && (
        <p
          role="status"
          className={clsx("notes-settings__message", {
            "notes-settings__message--error": !!error,
          })}
        >
          {error ?? message}
        </p>
      )}

      <div className="notes-dialog__actions">
        {confirming === "all" ? (
          <>
            <span className="notes-trash__question">
              Apagar de vez {describeTrashCount(notes?.length ?? 0)}?
            </span>
            <button type="button" onClick={() => setConfirming(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="notes-dialog__confirm notes-dialog__confirm--danger"
              disabled={!!busyId}
              onClick={() => run("all", () => notesApi.emptyTrash())}
            >
              Esvaziar
            </button>
          </>
        ) : (
          <>
            {!!notes?.length && (
              <button
                type="button"
                className="notes-trash__empty-button"
                onClick={() => {
                  setMessage(null);
                  setConfirming("all");
                }}
              >
                Esvaziar lixeira
              </button>
            )}
            <button type="button" onClick={onBack} autoFocus>
              Voltar
            </button>
          </>
        )}
      </div>
    </div>
  );
};
