import { createIcon } from "@excalidraw/excalidraw/components/icons";

// tabler icons (https://tabler.io/icons), same style as the editor's
const tablerIconProps = {
  width: 24,
  height: 24,
  fill: "none",
  strokeWidth: 2,
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

export const folderIcon = createIcon(
  <path d="M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2" />,
  tablerIconProps,
);

export const folderPlusIcon = createIcon(
  <g>
    <path d="M12 19h-7a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v3.5" />
    <path d="M16 19h6" />
    <path d="M19 16v6" />
  </g>,
  tablerIconProps,
);

export const calendarIcon = createIcon(
  <g>
    <path d="M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12z" />
    <path d="M16 3v4" />
    <path d="M8 3v4" />
    <path d="M4 11h16" />
    <path d="M11 15h1" />
    <path d="M12 15v3" />
  </g>,
  tablerIconProps,
);

export const chevronRightIcon = createIcon(
  <path d="M9 6l6 6l-6 6" />,
  tablerIconProps,
);

// filled with CSS (`fill`) when starred
export const starIcon = createIcon(
  <path d="M12 17.75l-6.172 3.245l1.179 -6.873l-5 -4.867l6.9 -1l3.086 -6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z" />,
  tablerIconProps,
);

export const checkIcon = createIcon(
  <path d="M5 12l5 5l10 -10" />,
  tablerIconProps,
);

export const settingsIcon = createIcon(
  <g>
    <path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z" />
    <path d="M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" />
  </g>,
  tablerIconProps,
);

export const downloadIcon = createIcon(
  <g>
    <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2" />
    <path d="M7 11l5 5l5 -5" />
    <path d="M12 4l0 12" />
  </g>,
  tablerIconProps,
);

export const uploadIcon = createIcon(
  <g>
    <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2" />
    <path d="M7 9l5 -5l5 5" />
    <path d="M12 4l0 12" />
  </g>,
  tablerIconProps,
);

export const arrowLeftIcon = createIcon(
  <g>
    <path d="M5 12l14 0" />
    <path d="M5 12l6 6" />
    <path d="M5 12l6 -6" />
  </g>,
  tablerIconProps,
);

export const arrowRightIcon = createIcon(
  <g>
    <path d="M5 12l14 0" />
    <path d="M13 18l6 -6" />
    <path d="M13 6l6 6" />
  </g>,
  tablerIconProps,
);

// home: back to the gallery, from a note (the editor's stroke, like the
// search icon next to it)
export const homeIcon = createIcon(
  <g strokeWidth={1.5}>
    <path d="M5 12l-2 0l9 -9l9 9l-2 0" />
    <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7" />
    <path d="M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6" />
  </g>,
  tablerIconProps,
);

// arrow-back-up: the notes that mention the open one
export const backlinkIcon = createIcon(
  <g>
    <path d="M9 14l-4 -4l4 -4" />
    <path d="M5 10h11a4 4 0 1 1 0 8h-1" />
  </g>,
  tablerIconProps,
);

// file-text
export const noteIcon = createIcon(
  <g>
    <path d="M14 3v4a1 1 0 0 0 1 1h4" />
    <path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z" />
    <path d="M9 9l1 0" />
    <path d="M9 13l6 0" />
    <path d="M9 17l6 0" />
  </g>,
  tablerIconProps,
);

export const sunIcon = createIcon(
  <g>
    <path d="M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" />
    <path d="M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7" />
  </g>,
  tablerIconProps,
);

export const moonIcon = createIcon(
  <path d="M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454z" />,
  tablerIconProps,
);

export const deviceDesktopIcon = createIcon(
  <g>
    <path d="M3 5a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-10z" />
    <path d="M7 20h10" />
    <path d="M9 16v4" />
    <path d="M15 16v4" />
  </g>,
  tablerIconProps,
);

// layout-grid: a folder opened in the gallery
export const galleryIcon = createIcon(
  <g>
    <path d="M4 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" />
    <path d="M14 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" />
    <path d="M4 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" />
    <path d="M14 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" />
  </g>,
  tablerIconProps,
);

// file-type-pdf
export const pdfIcon = createIcon(
  <g>
    <path d="M14 3v4a1 1 0 0 0 1 1h4" />
    <path d="M5 12v-7a2 2 0 0 1 2 -2h7l5 5v4" />
    <path d="M5 18h1.5a1.5 1.5 0 0 0 0 -3h-1.5v6" />
    <path d="M17 18h2" />
    <path d="M20 15h-3v6" />
    <path d="M11 15v6h1a2 2 0 0 0 2 -2v-2a2 2 0 0 0 -2 -2h-1z" />
  </g>,
  tablerIconProps,
);

// list-details: a formatted text card
export const cardIcon = createIcon(
  <g>
    <path d="M13 5h8" />
    <path d="M13 9h5" />
    <path d="M13 15h8" />
    <path d="M13 19h5" />
    <path d="M3 4m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" />
    <path d="M3 14m0 1a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z" />
  </g>,
  tablerIconProps,
);

// a template: a header bar over a block and lines
export const templateIcon = createIcon(
  <g>
    <path d="M5 4h14a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-14a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1z" />
    <path d="M5 12h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1z" />
    <path d="M14 12l6 0" />
    <path d="M14 16l6 0" />
    <path d="M14 20l6 0" />
  </g>,
  tablerIconProps,
);

export const chevronDownIcon = createIcon(
  <path d="M6 9l6 6l6 -6" />,
  tablerIconProps,
);

// "chart-dots-3": the map of the notes
export const notesMapIcon = createIcon(
  <g>
    <path d="M3 7a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />
    <path d="M14 15a2 2 0 1 0 4 0a2 2 0 1 0 -4 0" />
    <path d="M15 6a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" />
    <path d="M3 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0" />
    <path d="M9 17l5 -1.5" />
    <path d="M6.5 8.5l7.81 5.37" />
    <path d="M7 7l8 -1" />
  </g>,
  tablerIconProps,
);

export const plusIcon = createIcon(
  <g>
    <path d="M12 5l0 14" />
    <path d="M5 12l14 0" />
  </g>,
  tablerIconProps,
);

export const minusIcon = createIcon(<path d="M5 12l14 0" />, tablerIconProps);

// "focus-centered": fits the map in view
export const fitViewIcon = createIcon(
  <g>
    <path d="M4 8v-2a2 2 0 0 1 2 -2h2" />
    <path d="M4 16v2a2 2 0 0 0 2 2h2" />
    <path d="M16 4h2a2 2 0 0 1 2 2v2" />
    <path d="M16 20h2a2 2 0 0 0 2 -2v-2" />
    <path d="M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
  </g>,
  tablerIconProps,
);

// "trash": the trash of deleted notes
export const trashIcon = createIcon(
  <g>
    <path d="M4 7l16 0" />
    <path d="M10 11l0 6" />
    <path d="M14 11l0 6" />
    <path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12" />
    <path d="M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3" />
  </g>,
  tablerIconProps,
);

// "restore": takes a note out of the trash
export const restoreIcon = createIcon(
  <g>
    <path d="M3.06 13a9 9 0 1 0 .49 -4.087" />
    <path d="M3 4.001v5h5" />
    <path d="M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" />
  </g>,
  tablerIconProps,
);

// "folder-symlink": moves notes to a folder
export const folderMoveIcon = createIcon(
  <g>
    <path d="M3 21v-4a3 3 0 0 1 3 -3h5" />
    <path d="M8 17l3 -3l-3 -3" />
    <path d="M3 11v-5a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-5" />
  </g>,
  tablerIconProps,
);

// the note's save status, in the editor's top bar: one small icon each, in
// a box of fixed size, so a change of status never moves the bar's buttons
export const savedIcon = createIcon(
  <g>
    <path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
    <path d="M9 12l2 2l4 -4" />
  </g>,
  tablerIconProps,
);

export const unsavedIcon = createIcon(
  <g>
    <path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
    <path d="M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" fill="currentColor" />
  </g>,
  tablerIconProps,
);

// spins with CSS while saving
export const savingIcon = createIcon(
  <path d="M12 3a9 9 0 1 0 9 9" />,
  tablerIconProps,
);

export const saveErrorIcon = createIcon(
  <g>
    <path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
    <path d="M12 8v4" />
    <path d="M12 16h.01" />
  </g>,
  tablerIconProps,
);

export const saveConflictIcon = createIcon(
  <g>
    <path d="M10.24 3.957l-8.422 14.06a1.989 1.989 0 0 0 1.7 2.983h16.845a1.989 1.989 0 0 0 1.7 -2.983l-8.423 -14.06a1.989 1.989 0 0 0 -3.4 0z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </g>,
  tablerIconProps,
);
