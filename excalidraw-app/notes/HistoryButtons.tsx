import { arrowLeftIcon, arrowRightIcon } from "./icons";
import {
  describeNavigationShortcut,
  useNavigationShortcut,
} from "./navigationShortcuts";
import { goBackOrForward, useNoteHistory } from "./noteHistory";

/** ← and →: back to the previous note (or screen), and forward again */
export const HistoryButtons = ({ className }: { className: string }) => {
  const { canGoBack, canGoForward } = useNoteHistory();
  const backShortcut = useNavigationShortcut("back");
  const forwardShortcut = useNavigationShortcut("forward");
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => goBackOrForward("back")}
        disabled={!canGoBack}
        title={`Voltar (${describeNavigationShortcut(backShortcut)})`}
        aria-label="Voltar"
      >
        {arrowLeftIcon}
      </button>
      <button
        type="button"
        className={className}
        onClick={() => goBackOrForward("forward")}
        disabled={!canGoForward}
        title={`Avançar (${describeNavigationShortcut(forwardShortcut)})`}
        aria-label="Avançar"
      >
        {arrowRightIcon}
      </button>
    </>
  );
};
