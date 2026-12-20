import { CloseIcon, searchIcon } from "@excalidraw/excalidraw/components/icons";
import clsx from "clsx";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import {
  calendarIcon,
  fitViewIcon,
  folderIcon,
  minusIcon,
  notesMapIcon,
  plusIcon,
  starIcon,
} from "./icons";
import {
  createLayoutNodes,
  createSimulation,
  separateLabels,
  getBounds,
  settle,
} from "./noteGraphLayout";
import { foldersApi, getFolderPaths, notesApi } from "./notesApi";
import { buildMapItems } from "./notesMapItems";

import "./NotesMap.scss";

import type { LayoutNode, Simulation } from "./noteGraphLayout";
import type { Folder, NoteGraph, NoteSummary } from "./notesApi";
import type { MapItem, MapLink } from "./notesMapItems";

const UNTITLED = "Sem título";
/** how long the panel takes to go away */
const CLOSE_DURATION_MS = 180;
/** a label longer than this is cut */
const LABEL_MAX_LENGTH = 28;
/** from this zoom on, every note shows its title */
const LABELS_ZOOM = 1.15;
/** up to this many notes, every note shows its title */
const LABELS_COUNT = 30;
/** zoomed out past this, the names shrink with the map */
const LABELS_MIN_SCALE = 0.7;
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;
/** room around the notes when fitting them in view, in pixels */
const FIT_PADDING = 64;
/** how far the pointer moves before a press on a note becomes a drag */
const DRAG_THRESHOLD = 4;
/** the notes pop in one after the other, from the middle out, within this */
const ENTRANCE_SPREAD_MS = 520;
/** the dots of the background, in map units */
const GRID_SIZE = 28;
/** how long zooming to a note takes */
const VIEW_ANIMATION_MS = 480;
/** the room the panel of a note picked takes, on the right, in pixels */
const PANEL_ROOM = 300;
// tabler's folder and star, drawn inside the nodes (24 × 24)
const FOLDER_PATH =
  "M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2";
const STAR_PATH =
  "M12 17.75l-6.172 3.245l1.179 -6.873l-5 -4.867l6.9 -1l3.086 -6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z";

/**
 * what's shown: the map always opens with all of it (folders, their colors
 * and the notes without links); the buttons turn each off until it closes
 */
type Settings = {
  showFolders: boolean;
  colorful: boolean;
  showUnlinked: boolean;
};
const DEFAULT_SETTINGS: Settings = {
  showFolders: true,
  colorful: true,
  showUnlinked: true,
};
/** where earlier versions kept the buttons' state (no longer read) */
const OLD_SETTINGS_KEY = "excalidraw-notes-map";

type Scope = "all" | "around";
type View = { x: number; y: number; k: number };

/**
 * where the notes were the last time the map was open (this session): the
 * map opens as it was left
 */
const lastPlaces = new Map<string, { x: number; y: number }>();

const prefersReducedMotion = () =>
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** case and accents ignored */
const normalize = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

const cutLabel = (title: string) =>
  title.length > LABEL_MAX_LENGTH
    ? `${title.slice(0, LABEL_MAX_LENGTH - 1).trimEnd()}…`
    : title;

/**
 * How wide a name under a note or folder is drawn, in map units, at its
 * largest there: names keep their size on screen down to this zoom, and
 * shrink with the map below it
 */
let measureContext: CanvasRenderingContext2D | null | undefined;
const measureLabel = (text: string, isFolder: boolean) => {
  if (measureContext === undefined) {
    measureContext = document.createElement("canvas").getContext("2d");
  }
  if (!measureContext) {
    // ~0.55 of the font size per letter
    return (text.length * (isFolder ? 7 : 6.6)) / LABELS_MIN_SCALE;
  }
  measureContext.font = `${isFolder ? 700 : 500} ${
    isFolder ? 12.5 : 12
  }px Assistant, system-ui, -apple-system, sans-serif`;
  // + the halo around the letters
  return (measureContext.measureText(text).width + 4) / LABELS_MIN_SCALE;
};

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

const getItemName = (item: MapItem) =>
  item.kind === "note" ? item.note.title || UNTITLED : item.folder.name;

const stopKey = (event: React.KeyboardEvent) => {
  if (event.key !== "Escape") {
    event.nativeEvent.stopPropagation();
  }
};

/** a curve from `a` to `b`, bending to the left, ending on their edges */
const curveBetween = (a: LayoutNode, b: LayoutNode, bend: number) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy) || 1;
  const cx = (a.x + b.x) / 2 - (dy / distance) * distance * bend;
  const cy = (a.y + b.y) / 2 + (dx / distance) * distance * bend;
  const toward = (from: LayoutNode, gap: number) => {
    const ux = cx - from.x;
    const uy = cy - from.y;
    const length = Math.hypot(ux, uy) || 1;
    return {
      x: from.x + (ux / length) * (from.radius + gap),
      y: from.y + (uy / length) * (from.radius + gap),
    };
  };
  const start = toward(a, 1);
  const end = toward(b, 3);
  return `M${start.x} ${start.y}Q${cx} ${cy} ${end.x} ${end.y}`;
};

/**
 * The map of the notes: each note a dot and each folder a square, with a
 * curved arrow from a note to each note it mentions with `@` and a dotted
 * line to its folder, laid out like an Obsidian graph. The favorites wear a
 * star. Hover a note to see its links, click it to open it, drag it to move
 * it; drag the background to move around and scroll (or pinch) to zoom.
 * Opened from a note, it starts on that note and the notes around it.
 */
export const NotesMap = ({
  theme,
  currentNoteId = null,
  onOpenNote,
  onClose,
}: {
  theme: "light" | "dark";
  /** the open note, when opened from one: highlighted, and the map starts
   * on the notes linked to it */
  currentNoteId?: string | null;
  onOpenNote: (note: NoteSummary) => void;
  onClose: () => void;
}) => {
  const [graph, setGraph] = useState<NoteGraph | null>(null);
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>(currentNoteId ? "around" : "all");
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const { showUnlinked } = settings;
  const [query, setQuery] = useState("");
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [isClosing, setIsClosing] = useState(false);
  // re-renders as the notes move
  const [, setFrame] = useState(0);

  const svgRef = useRef<SVGSVGElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const simulationRef = useRef<Simulation | null>(null);
  // when each item pops in, from the middle out
  const entranceRef = useRef(new Map<string, number>());
  const viewRef = useRef(view);
  viewRef.current = view;
  const pickedIdRef = useRef(pickedId);
  pickedIdRef.current = pickedId;
  // the latest `unpick`, for the Escape key
  const unpickRef = useRef(() => {});

  const updateSettings = (change: Partial<Settings>) =>
    setSettings((settings) => ({ ...settings, ...change }));

  // what earlier versions kept: not used anymore
  useEffect(() => {
    try {
      localStorage.removeItem(OLD_SETTINGS_KEY);
    } catch {
      // nothing kept
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      notesApi.graph({ signal: controller.signal }),
      // without the folders, the map still shows the notes
      foldersApi.list().catch(() => [] as Folder[]),
    ])
      .then(([graph, folders]) => {
        setFolders(folders);
        setGraph(graph);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          console.error("Failed to load the map of the notes", error);
          setError("Não foi possível carregar o mapa das notas.");
        }
      });
    return () => controller.abort();
  }, []);

  const folderPaths = useMemo(() => getFolderPaths(folders ?? []), [folders]);

  const close = useCallback(() => {
    if (prefersReducedMotion()) {
      onClose();
      return;
    }
    setIsClosing(true);
    window.setTimeout(onClose, CLOSE_DURATION_MS);
  }, [onClose]);

  const open = useCallback(
    (note: NoteSummary) => {
      if (note.id === currentNoteId) {
        close();
        return;
      }
      onOpenNote(note);
      onClose();
    },
    [currentNoteId, onOpenNote, onClose, close],
  );

  const { items, links } = useMemo(
    () =>
      graph
        ? buildMapItems({
            graph,
            folders: folders ?? [],
            scope,
            currentNoteId,
            showUnlinked,
            showFolders: settings.showFolders,
          })
        : { items: [] as MapItem[], links: [] as MapLink[] },
    [graph, folders, scope, currentNoteId, showUnlinked, settings.showFolders],
  );
  const itemsById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  );
  const noteCount = items.filter((item) => item.kind === "note").length;
  const folderCount = items.length - noteCount;
  const mentionCount = links.filter((link) => link.kind === "mention").length;
  const currentHasLinks =
    !!currentNoteId &&
    !!graph?.links.some(
      (link) => link.source === currentNoteId || link.target === currentNoteId,
    );

  // the item picked left the map (e.g. "Pastas" turned off)
  useEffect(() => {
    if (pickedId && !itemsById.has(pickedId)) {
      setPickedId(null);
    }
  }, [pickedId, itemsById]);

  const layoutKey = `${items.map((item) => item.id).join(",")}|${links.length}`;

  const getSize = () => {
    const rect = svgRef.current?.getBoundingClientRect();
    return { width: rect?.width || 800, height: rect?.height || 600 };
  };

  /** zooms so that the notes fit (the open note in the middle, if any) */
  /**
   * the view where `nodes` fit (`centerId` in the middle, if any), leaving
   * `rightInset` pixels free on the right (for the panel of a note picked)
   */
  const computeFit = (
    nodes: readonly LayoutNode[],
    { centerId = null as string | null, rightInset = 0, maxZoom = 1.9 } = {},
  ): View => {
    const { width: fullWidth, height } = getSize();
    const width = fullWidth - rightInset;
    const bounds = getBounds(nodes);
    const boxWidth = bounds.maxX - bounds.minX;
    const boxHeight = bounds.maxY - bounds.minY;
    const k = Math.min(
      maxZoom,
      Math.max(
        MIN_ZOOM,
        Math.min(
          (width - FIT_PADDING * 2) / Math.max(boxWidth, 1),
          (height - FIT_PADDING * 2) / Math.max(boxHeight, 1),
        ),
      ),
    );
    const center = centerId && nodes.find((node) => node.id === centerId);
    const cx = center ? center.x : (bounds.minX + bounds.maxX) / 2;
    const cy = center ? center.y : (bounds.minY + bounds.maxY) / 2;
    return { x: width / 2 - cx * k, y: height / 2 - cy * k, k };
  };

  // glides from the view shown to `target`
  const viewAnimationRef = useRef(0);
  const animateView = useCallback((target: View) => {
    cancelAnimationFrame(viewAnimationRef.current);
    if (prefersReducedMotion()) {
      setView(target);
      return;
    }
    const from = viewRef.current;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / VIEW_ANIMATION_MS);
      // ease out
      const e = 1 - (1 - t) ** 3;
      // zooms in "log space", so that zooming far feels even
      const k = from.k * (target.k / from.k) ** e;
      // the point at the middle of the screen moves straight
      const { width, height } = getSize();
      const fromCenter = {
        x: (width / 2 - from.x) / from.k,
        y: (height / 2 - from.y) / from.k,
      };
      const toCenter = {
        x: (width / 2 - target.x) / target.k,
        y: (height / 2 - target.y) / target.k,
      };
      const cx = fromCenter.x + (toCenter.x - fromCenter.x) * e;
      const cy = fromCenter.y + (toCenter.y - fromCenter.y) * e;
      const offsetX = target.x + toCenter.x * target.k - width / 2;
      const offsetY = target.y + toCenter.y * target.k - height / 2;
      setView({
        x: width / 2 - cx * k + offsetX * e,
        y: height / 2 - cy * k + offsetY * e,
        k,
      });
      if (t < 1) {
        viewAnimationRef.current = requestAnimationFrame(step);
      }
    };
    viewAnimationRef.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => () => cancelAnimationFrame(viewAnimationRef.current), []);

  /** zooms so that every note fits */
  const fitAll = (animated = true) => {
    const nodes = simulationRef.current?.nodes ?? [];
    const target = computeFit(nodes, {
      centerId: scope === "around" ? currentNoteId : null,
    });
    if (animated) {
      animateView(target);
    } else {
      setView(target);
    }
  };

  // a new layout each time what's shown changes, starting from where the
  // notes were, settled before it shows so that the view fits it
  useLayoutEffect(() => {
    if (!graph) {
      return;
    }
    const nodes = createLayoutNodes(
      items.map((item) => item.id),
      links,
      lastPlaces,
    );
    // every name shows (few notes): the notes keep their names apart too
    const withLabels =
      items.filter((item) => item.kind === "note").length <= LABELS_COUNT;
    for (const node of nodes) {
      const item = itemsById.get(node.id)!;
      node.radius = item.radius;
      if (withLabels) {
        node.labelWidth = measureLabel(
          cutLabel(getItemName(item)),
          item.kind === "folder",
        );
      }
    }
    const known = nodes.every((node) => lastPlaces.has(node.id));
    const simulation = createSimulation(nodes, links, {
      alpha: known ? 0.08 : 1,
    });
    if (!known) {
      settle(simulation, 600);
    }
    separateLabels(nodes);
    for (const node of nodes) {
      lastPlaces.set(node.id, { x: node.x, y: node.y });
    }
    simulationRef.current = simulation;
    setView(
      computeFit(nodes, {
        centerId: scope === "around" ? currentNoteId : null,
      }),
    );

    // the ones not shown yet pop in from the middle out
    const bounds = getBounds(nodes);
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    const reach =
      Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) / 2 || 1;
    for (const node of nodes) {
      if (!entranceRef.current.has(node.id)) {
        entranceRef.current.set(
          node.id,
          Math.round(
            (Math.hypot(node.x - cx, node.y - cy) / reach) * ENTRANCE_SPREAD_MS,
          ),
        );
      }
    }
    setFrame((frame) => frame + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, layoutKey]);

  // moves the notes until they settle, a frame at a time
  const frameRef = useRef(0);
  const run = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    const step = () => {
      const simulation = simulationRef.current;
      if (!simulation) {
        return;
      }
      const moving = simulation.tick() && simulation.tick();
      if (!moving) {
        // settled: names that still overlap move apart
        separateLabels(simulation.nodes);
      }
      for (const node of simulation.nodes) {
        lastPlaces.set(node.id, { x: node.x, y: node.y });
      }
      setFrame((frame) => frame + 1);
      if (moving) {
        frameRef.current = requestAnimationFrame(step);
      }
    };
    frameRef.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => {
    if (!graph || prefersReducedMotion()) {
      return;
    }
    run();
    return () => cancelAnimationFrame(frameRef.current);
  }, [graph, layoutKey, run]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Escape clears the search first, then closes
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (query) {
        setQuery("");
      } else if (pickedIdRef.current) {
        unpickRef.current();
      } else {
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [query, close]);

  // scrolling or pinching zooms around the pointer (not passive: the page
  // mustn't scroll or zoom)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const lines = event.deltaMode === 1 ? 16 : 1;
      const speed = event.ctrlKey ? 0.01 : 0.0018;
      const { x, y, k } = viewRef.current;
      const next = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, k * Math.exp(-event.deltaY * lines * speed)),
      );
      setView({
        x: px - ((px - x) / k) * next,
        y: py - ((py - y) / k) * next,
        k: next,
      });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [graph]);

  const zoomBy = (factor: number) => {
    const { width, height } = getSize();
    const { x, y, k } = viewRef.current;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k * factor));
    setView({
      x: width / 2 - ((width / 2 - x) / k) * next,
      y: height / 2 - ((height / 2 - y) / k) * next,
      k: next,
    });
  };

  /** picks a note (or folder) and zooms to it and what's linked to it */
  const focusOn = (id: string) => {
    const nodes = simulationRef.current?.nodes ?? [];
    const around = new Set([id]);
    for (const { source, target } of links) {
      if (source === id) {
        around.add(target);
      } else if (target === id) {
        around.add(source);
      }
    }
    const shown = nodes.filter((node) => around.has(node.id));
    if (!shown.length) {
      return;
    }
    setPickedId(id);
    setHoverId(null);
    animateView(
      computeFit(shown, {
        rightInset: PANEL_ROOM,
        maxZoom: 2.2,
        // alone: not too close
        ...(shown.length === 1 && { maxZoom: 1.6 }),
      }),
    );
  };

  /** lets go of the note picked, and shows them all again */
  const unpick = () => {
    setPickedId(null);
    fitAll();
  };
  unpickRef.current = unpick;

  // dragging the background moves around; dragging a note moves it, and
  // pressing one without moving opens it (a folder: shows its notes)
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    view: View;
    node: LayoutNode | null;
    moved: boolean;
  } | null>(null);

  const toMap = (clientX: number, clientY: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const { x, y, k } = viewRef.current;
    return {
      x: (clientX - rect.left - x) / k,
      y: (clientY - rect.top - y) / k,
    };
  };

  const onPointerDown = (
    event: React.PointerEvent,
    node: LayoutNode | null = null,
  ) => {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    svgRef.current?.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      view: viewRef.current,
      node,
      moved: false,
    };
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) {
      return;
    }
    if (!drag.moved) {
      drag.moved = true;
      if (drag.node) {
        drag.node.pinned = true;
        simulationRef.current?.reheat(0.3, 0.3);
        run();
      }
    }
    if (drag.node) {
      const place = toMap(event.clientX, event.clientY);
      drag.node.x = place.x;
      drag.node.y = place.y;
      lastPlaces.set(drag.node.id, place);
      setFrame((frame) => frame + 1);
    } else {
      setView({ ...drag.view, x: drag.view.x + dx, y: drag.view.y + dy });
    }
  };

  const onPointerUp = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    if (drag.node) {
      drag.node.pinned = false;
      if (drag.moved) {
        // settles around where it was dropped
        simulationRef.current?.reheat(0.15, 0);
        run();
      } else {
        // a click zooms to the note and its links; a second one opens it
        const item = itemsById.get(drag.node.id);
        if (item?.kind === "note" && pickedId === item.id) {
          open(item.note);
        } else if (item && pickedId === item.id) {
          unpick();
        } else if (item) {
          focusOn(item.id);
        }
      }
    } else if (!drag.moved && pickedId) {
      // a click on the background shows them all again
      unpick();
    }
  };

  const matches = useMemo(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    if (!words.length) {
      return null;
    }
    return new Set(
      items
        .filter((item) => {
          const name = normalize(getItemName(item));
          return words.every((word) => name.includes(word));
        })
        .map((item) => item.id),
    );
  }, [query, items]);

  /** Enter in the search: goes to the best match, and opens it if it's
   * already the one picked */
  const goToMatch = () => {
    if (!matches?.size) {
      return;
    }
    if (pickedId && matches.has(pickedId)) {
      const item = itemsById.get(pickedId);
      if (item?.kind === "note") {
        open(item.note);
      }
      return;
    }
    // the notes first, the most linked first
    const best = [...matches].sort((a, b) => {
      const itemA = itemsById.get(a)!;
      const itemB = itemsById.get(b)!;
      return (
        Number(itemA.kind === "folder") - Number(itemB.kind === "folder") ||
        (itemB.kind === "note" ? itemB.degree : 0) -
          (itemA.kind === "note" ? itemA.degree : 0)
      );
    })[0];
    focusOn(best);
  };

  // what's linked to the item under the pointer (or picked): a note's `@`
  // links and folder, a folder's notes and folders
  const focusId = hoverId ?? pickedId;
  const focusNeighbors = useMemo(() => {
    if (!focusId) {
      return null;
    }
    const around = new Set([focusId]);
    for (const { source, target } of links) {
      if (source === focusId) {
        around.add(target);
      } else if (target === focusId) {
        around.add(source);
      }
    }
    return around;
  }, [focusId, links]);

  const nodes = simulationRef.current?.nodes ?? [];
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const showAllLabels = view.k >= LABELS_ZOOM || noteCount <= LABELS_COUNT;
  // two notes that mention each other: each arrow bends its own way
  const linkKeys = new Set(
    links.map((link) => `${link.source}>${link.target}`),
  );

  const hovered = hoverId ? itemsById.get(hoverId) : undefined;
  const picked = pickedId ? itemsById.get(pickedId) : undefined;
  const hoveredNode = hoverId ? nodesById.get(hoverId) : undefined;
  const linkCounts = (id: string) => {
    let out = 0;
    let into = 0;
    for (const link of graph?.links ?? []) {
      if (link.source === id) {
        out++;
      } else if (link.target === id) {
        into++;
      }
    }
    return { out, into };
  };

  const unlinkedCount = graph
    ? graph.notes.filter(
        (note) =>
          !graph.links.some(
            (link) => link.source === note.id || link.target === note.id,
          ),
      ).length
    : 0;
  const hasNoLinks = !!graph && !graph.links.length;
  // the colors of the folders at the root shown, for the legend
  const legend = settings.colorful
    ? (folders ?? [])
        .filter((folder) => !folder.parentId)
        .map((folder) => ({
          folder,
          colorIndex:
            items.find(
              (item) =>
                item.colorIndex !== null &&
                (item.kind === "folder"
                  ? folderPaths.get(item.folder.id)?.split(" › ")[0] ===
                    folder.name
                  : !!item.note.folderId &&
                    folderPaths.get(item.note.folderId)?.split(" › ")[0] ===
                      folder.name),
            )?.colorIndex ?? null,
        }))
        .filter(({ colorIndex }) => colorIndex !== null)
        .sort((a, b) => a.folder.name.localeCompare(b.folder.name))
    : [];

  return createPortal(
    <div
      className={clsx("notes-map", {
        "notes-map--dark": theme === "dark",
        "notes-map--closing": isClosing,
      })}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          close();
        }
      }}
      // React handles the keys where the map is mounted (the page's body):
      // they stop there, before the editor's and the gallery's listeners
      onKeyDown={stopKey}
      onKeyUp={stopKey}
    >
      <div
        className="notes-map__panel"
        role="dialog"
        aria-modal="true"
        aria-label="Mapa das notas"
      >
        <div className="notes-map__glass">
          <header className="notes-map__header">
            <h2>
              {notesMapIcon}
              Mapa das notas
            </h2>
            <label className="notes-map__search">
              {searchIcon}
              <input
                ref={inputRef}
                type="search"
                placeholder="Encontrar nota ou pasta"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    goToMatch();
                  }
                }}
              />
              {matches && (
                <span className="notes-map__count">
                  {matches.size ? matches.size : "nenhuma"}
                </span>
              )}
            </label>
            <div className="notes-map__filters">
              {currentNoteId && (
                <div className="notes-map__segmented" role="radiogroup">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={scope === "around"}
                    className={clsx({ "is-active": scope === "around" })}
                    onClick={() => setScope("around")}
                    title="As notas ligadas a esta, até duas ligações de distância"
                  >
                    Esta nota
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={scope === "all"}
                    className={clsx({ "is-active": scope === "all" })}
                    onClick={() => setScope("all")}
                  >
                    Todas
                  </button>
                </div>
              )}
              <button
                type="button"
                className={clsx("notes-map__chip", {
                  "is-active": settings.showFolders,
                })}
                aria-pressed={settings.showFolders}
                onClick={() =>
                  updateSettings({ showFolders: !settings.showFolders })
                }
                title="Mostra as pastas, ligadas às notas que estão nelas"
              >
                {folderIcon}
                Pastas
              </button>
              <button
                type="button"
                className={clsx("notes-map__chip", {
                  "is-active": settings.colorful,
                })}
                aria-pressed={settings.colorful}
                onClick={() => updateSettings({ colorful: !settings.colorful })}
                title="Pinta cada nota com a cor da pasta em que está"
              >
                <span className="notes-map__swatches" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                Cores
              </button>
              {scope === "all" && unlinkedCount > 0 && (
                <button
                  type="button"
                  className={clsx("notes-map__chip", {
                    "is-active": showUnlinked,
                  })}
                  aria-pressed={showUnlinked}
                  onClick={() =>
                    updateSettings({ showUnlinked: !showUnlinked })
                  }
                  title="Mostra também as notas que não citam nem são citadas por nenhuma"
                >
                  Sem ligação · {unlinkedCount}
                </button>
              )}
            </div>
            <button
              type="button"
              className="notes-map__close"
              onClick={close}
              aria-label="Fechar"
              title="Fechar (Esc)"
            >
              {CloseIcon}
            </button>
          </header>

          <div className="notes-map__body">
            <svg
              ref={svgRef}
              className={clsx("notes-map__canvas", {
                "notes-map__canvas--dragging": dragRef.current?.moved,
              })}
              onPointerDown={(event) => onPointerDown(event)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            >
              <defs>
                <pattern
                  id="notes-map-grid"
                  width={GRID_SIZE}
                  height={GRID_SIZE}
                  patternUnits="userSpaceOnUse"
                  patternTransform={`translate(${view.x} ${view.y}) scale(${view.k})`}
                >
                  <circle
                    cx={GRID_SIZE / 2}
                    cy={GRID_SIZE / 2}
                    r={1.1}
                    className="notes-map__grid-dot"
                  />
                </pattern>
                <radialGradient id="notes-map-shine" cx="35%" cy="28%" r="75%">
                  <stop offset="0" stopColor="#fff" stopOpacity="0.6" />
                  <stop offset="0.55" stopColor="#fff" stopOpacity="0.08" />
                  <stop offset="1" stopColor="#fff" stopOpacity="0" />
                </radialGradient>
                {["", "-active"].map((variant) => (
                  <marker
                    key={variant}
                    id={`notes-map-arrow${variant}`}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto-start-reverse"
                    markerUnits="userSpaceOnUse"
                  >
                    <path
                      d="M1 1.5L8.5 5L1 8.5Q2.6 5 1 1.5z"
                      className={clsx("notes-map__arrow", {
                        "notes-map__arrow--active": variant,
                      })}
                    />
                  </marker>
                ))}
              </defs>
              <rect
                className="notes-map__grid"
                width="100%"
                height="100%"
                fill="url(#notes-map-grid)"
              />
              <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
                {links.map((link) => {
                  const a = nodesById.get(link.source);
                  const b = nodesById.get(link.target);
                  if (!a || !b) {
                    return null;
                  }
                  const active =
                    !!focusId &&
                    (link.source === focusId || link.target === focusId);
                  const dimmed =
                    (!!focusId && !active) ||
                    (!!matches &&
                      !matches.has(link.source) &&
                      !matches.has(link.target));
                  const isFolder = link.kind === "folder";
                  const mutual = linkKeys.has(`${link.target}>${link.source}`);
                  return (
                    <path
                      key={`${link.source}>${link.target}`}
                      className={clsx("notes-map__link", {
                        "notes-map__link--folder": isFolder,
                        "notes-map__link--active": active,
                        "notes-map__link--dimmed": dimmed,
                        "notes-map__link--ambiguous": link.ambiguous,
                      })}
                      d={curveBetween(
                        a,
                        b,
                        isFolder ? 0 : mutual ? 0.16 : 0.09,
                      )}
                      strokeWidth={
                        (isFolder
                          ? 1.8
                          : 1.3 + Math.min(link.mentions - 1, 3) * 0.45) /
                        Math.max(view.k, 0.6)
                      }
                      markerEnd={
                        isFolder
                          ? undefined
                          : `url(#notes-map-arrow${active ? "-active" : ""})`
                      }
                    />
                  );
                })}
                {/* the links of the note picked draw themselves, and a dot
                    runs along each, from the note with the @ to the one
                    it mentions */}
                {pickedId &&
                  links
                    .filter(
                      (link) =>
                        link.source === pickedId || link.target === pickedId,
                    )
                    .map((link, index) => {
                      const a = nodesById.get(link.source);
                      const b = nodesById.get(link.target);
                      if (!a || !b) {
                        return null;
                      }
                      const isFolder = link.kind === "folder";
                      const mutual = linkKeys.has(
                        `${link.target}>${link.source}`,
                      );
                      const d = curveBetween(
                        a,
                        b,
                        isFolder ? 0 : mutual ? 0.16 : 0.09,
                      );
                      const delay = 0.22 + index * 0.06;
                      return (
                        <g
                          key={`${pickedId}:${link.source}>${link.target}`}
                          className={clsx("notes-map__trace", {
                            "notes-map__trace--folder": isFolder,
                          })}
                          style={
                            { "--delay": `${delay}s` } as React.CSSProperties
                          }
                        >
                          <path
                            d={d}
                            pathLength={1}
                            strokeWidth={
                              (isFolder ? 1.6 : 2.2) / Math.max(view.k, 0.6)
                            }
                          />
                          {!isFolder && !prefersReducedMotion() && (
                            <circle r={2.6 / Math.max(view.k, 0.6)}>
                              <animateMotion
                                dur="1.7s"
                                begin={`${delay + 0.55}s`}
                                repeatCount="indefinite"
                                path={d}
                                keyPoints="0;1"
                                keyTimes="0;1"
                                calcMode="spline"
                                keySplines="0.45 0 0.55 1"
                              />
                            </circle>
                          )}
                        </g>
                      );
                    })}
                {nodes.map((node) => {
                  const item = itemsById.get(node.id);
                  if (!item) {
                    return null;
                  }
                  const isCurrent = node.id === currentNoteId;
                  const isFocus = node.id === focusId;
                  const isNeighbor = !!focusNeighbors?.has(node.id);
                  const isMatch = !!matches?.has(node.id);
                  const dimmed =
                    (!!focusNeighbors && !isNeighbor) ||
                    (!!matches && !isMatch && !isFocus);
                  const isFolder = item.kind === "folder";
                  const showLabel =
                    isCurrent ||
                    isFocus ||
                    isMatch ||
                    (isNeighbor && !!focusId) ||
                    ((showAllLabels || isFolder) && !dimmed);
                  const r = node.radius;
                  const starSize = Math.max(9, r * 0.95);
                  const color =
                    settings.colorful && item.colorIndex !== null
                      ? `notes-map__node--c${item.colorIndex}`
                      : null;
                  return (
                    <g
                      key={node.id}
                      data-note-id={isFolder ? undefined : node.id}
                      data-folder-id={isFolder ? item.folder.id : undefined}
                      className={clsx("notes-map__node", color, {
                        "notes-map__node--folder": isFolder,
                        "notes-map__node--current": isCurrent,
                        "notes-map__node--daily":
                          item.kind === "note" && item.note.isDaily,
                        "notes-map__node--focus": isFocus,
                        "notes-map__node--match": isMatch,
                        "notes-map__node--dimmed": dimmed,
                      })}
                      transform={`translate(${node.x} ${node.y})`}
                      style={
                        {
                          "--delay": `${
                            entranceRef.current.get(node.id) ?? 0
                          }ms`,
                        } as React.CSSProperties
                      }
                      onPointerDown={(event) => onPointerDown(event, node)}
                      onPointerEnter={() => setHoverId(node.id)}
                      onPointerLeave={() =>
                        setHoverId((id) => (id === node.id ? null : id))
                      }
                    >
                      {pickedId && (isFocus || isNeighbor) && (
                        <circle
                          key={pickedId}
                          className={clsx("notes-map__ripple", {
                            "notes-map__ripple--picked": node.id === pickedId,
                          })}
                          r={r + 3}
                        />
                      )}
                      <g className="notes-map__node-body">
                        {/* a bigger target than the dot */}
                        <circle
                          className="notes-map__hit"
                          r={Math.max(r + 6, 12 / view.k)}
                        />
                        {(isCurrent || isFocus || isMatch) &&
                          (isFolder ? (
                            <rect
                              className="notes-map__halo"
                              x={-r - 5}
                              y={-r - 5}
                              width={2 * r + 10}
                              height={2 * r + 10}
                              rx={r * 0.45 + 5}
                            />
                          ) : (
                            <circle className="notes-map__halo" r={r + 6} />
                          ))}
                        {isFolder ? (
                          <>
                            <rect
                              className="notes-map__folder"
                              x={-r}
                              y={-r}
                              width={2 * r}
                              height={2 * r}
                              rx={r * 0.45}
                            />
                            <path
                              className="notes-map__folder-icon"
                              d={FOLDER_PATH}
                              transform={`translate(${-r * 0.55} ${
                                -r * 0.55
                              }) scale(${(r * 1.1) / 24})`}
                              strokeWidth={(1.6 * 24) / (r * 1.1)}
                            />
                          </>
                        ) : (
                          <>
                            <circle className="notes-map__dot" r={r} />
                            <circle
                              className="notes-map__shine"
                              r={r}
                              fill="url(#notes-map-shine)"
                            />
                          </>
                        )}
                        {item.kind === "note" && item.note.isFavorite && (
                          <path
                            className="notes-map__star"
                            d={STAR_PATH}
                            transform={`translate(${r * 0.35} ${
                              -r * 0.35 - starSize
                            }) scale(${starSize / 24})`}
                            strokeWidth={(1.4 * 24) / starSize}
                          />
                        )}
                      </g>
                      {showLabel && (
                        <text
                          className="notes-map__label"
                          y={r + 15 / Math.max(view.k, LABELS_MIN_SCALE)}
                          style={{
                            fontSize: `${
                              (isFolder ? 12.5 : 12) /
                              Math.max(view.k, LABELS_MIN_SCALE)
                            }px`,
                          }}
                        >
                          {cutLabel(getItemName(item))}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>

            {hovered &&
              hoveredNode &&
              hovered.id !== pickedId &&
              !dragRef.current?.moved && (
                <ItemCard
                  item={hovered}
                  folderPath={
                    hovered.kind === "note"
                      ? hovered.note.folderId
                        ? folderPaths.get(hovered.note.folderId) ?? null
                        : null
                      : // a folder: where it is
                      hovered.folder.parentId
                      ? folderPaths.get(hovered.folder.parentId) ?? null
                      : null
                  }
                  counts={linkCounts(hovered.id)}
                  isCurrent={hovered.id === currentNoteId}
                  left={view.x + hoveredNode.x * view.k}
                  top={view.y + (hoveredNode.y - hoveredNode.radius) * view.k}
                />
              )}

            {picked && (
              <RelationsPanel
                key={picked.id}
                item={picked}
                items={items}
                links={links}
                folderPath={
                  picked.kind === "note"
                    ? picked.note.folderId
                      ? folderPaths.get(picked.note.folderId) ?? null
                      : null
                    : picked.folder.parentId
                    ? folderPaths.get(picked.folder.parentId) ?? null
                    : null
                }
                isCurrent={picked.id === currentNoteId}
                onOpen={open}
                onPick={focusOn}
                onClose={unpick}
              />
            )}

            {legend.length > 0 && (
              <ul className="notes-map__legend" aria-label="Cores das pastas">
                {legend.map(({ folder, colorIndex }) => (
                  <li
                    key={folder.id}
                    className={`notes-map__legend--c${colorIndex}`}
                  >
                    <i />
                    {folder.name}
                  </li>
                ))}
              </ul>
            )}

            {error && <p className="notes-map__message">{error}</p>}
            {!error && graph && hasNoLinks && !settings.showFolders && (
              <p className="notes-map__message">
                Nenhuma nota cita outra ainda.
                <span>
                  Escreva @ e o nome de uma nota num texto do desenho para ligar
                  as duas.
                </span>
              </p>
            )}
            {!error &&
              graph &&
              !hasNoLinks &&
              scope === "around" &&
              currentNoteId &&
              !currentHasLinks && (
                <p className="notes-map__message">
                  Esta nota ainda não cita nem é citada por nenhuma.
                  <span>Veja todas as notas em "Todas".</span>
                </p>
              )}

            <div className="notes-map__zoom">
              <button
                type="button"
                onClick={() => zoomBy(1.3)}
                aria-label="Aproximar"
                title="Aproximar"
              >
                {plusIcon}
              </button>
              <button
                type="button"
                onClick={() => zoomBy(1 / 1.3)}
                aria-label="Afastar"
                title="Afastar"
              >
                {minusIcon}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPickedId(null);
                  fitAll();
                }}
                aria-label="Ver tudo"
                title="Ver tudo"
              >
                {fitViewIcon}
              </button>
            </div>
          </div>

          <footer className="notes-map__footer">
            <span className="notes-map__stats">
              {graph
                ? [
                    plural(noteCount, "nota", "notas"),
                    plural(mentionCount, "ligação", "ligações"),
                    folderCount ? plural(folderCount, "pasta", "pastas") : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "Carregando…"}
            </span>
            <span aria-hidden="true">clique aproxima, de novo abre</span>
            <span aria-hidden="true">arraste para mover</span>
            <span aria-hidden="true">role para o zoom</span>
            <span aria-hidden="true">
              <kbd>Esc</kbd> fechar
            </span>
          </footer>
        </div>
      </div>
    </div>,
    document.body,
  );
};

/** what's under the pointer: a note's title, folder and links, or a folder */
const ItemCard = ({
  item,
  folderPath,
  counts,
  isCurrent,
  left,
  top,
}: {
  item: MapItem;
  folderPath: string | null;
  counts: { out: number; into: number };
  isCurrent: boolean;
  left: number;
  top: number;
}) => (
  <div className="notes-map__card" style={{ left, top }} role="tooltip">
    {item.kind === "note" ? (
      <>
        <span className="notes-map__card-thumbnail">
          {item.note.hasThumbnail && (
            <img
              src={notesApi.thumbnailURL(item.note)}
              alt=""
              draggable={false}
            />
          )}
        </span>
        <span className="notes-map__card-text">
          <strong>
            {item.note.title || UNTITLED}
            {item.note.isFavorite && (
              <span className="notes-map__card-star" title="Favorita">
                {starIcon}
              </span>
            )}
          </strong>
          <span className="notes-map__card-detail">
            {item.note.isDaily ? calendarIcon : folderIcon}
            {isCurrent ? "Esta nota · " : ""}
            {item.note.isDaily ? "Notas Diárias" : folderPath ?? "Minhas notas"}
          </span>
          <span className="notes-map__card-detail">
            cita {plural(counts.out, "nota", "notas")} · citada por{" "}
            {plural(counts.into, "nota", "notas")}
          </span>
        </span>
      </>
    ) : (
      <span className="notes-map__card-text">
        <strong>{item.folder.name}</strong>
        <span className="notes-map__card-detail">
          {item.folder.kind === "daily" ? calendarIcon : folderIcon}
          {folderPath ?? "Minhas notas"}
        </span>
        <span className="notes-map__card-detail">
          {plural(item.noteCount, "nota no mapa", "notas no mapa")} · clique
          para destacar
        </span>
      </span>
    )}
  </div>
);

/**
 * The note (or folder) picked on the map: what it mentions and what mentions
 * it (a folder: its notes), each a click away, and the way to open it
 */
const RelationsPanel = ({
  item,
  items,
  links,
  folderPath,
  isCurrent,
  onOpen,
  onPick,
  onClose,
}: {
  item: MapItem;
  items: readonly MapItem[];
  links: readonly MapLink[];
  folderPath: string | null;
  isCurrent: boolean;
  onOpen: (note: NoteSummary) => void;
  onPick: (id: string) => void;
  onClose: () => void;
}) => {
  const byId = new Map(items.map((other) => [other.id, other]));
  const list = (ids: string[]) =>
    ids
      .map((id) => byId.get(id))
      .filter((other): other is MapItem => !!other)
      .sort((a, b) => getItemName(a).localeCompare(getItemName(b)));
  const sections =
    item.kind === "note"
      ? [
          {
            title: "Cita",
            items: list(
              links
                .filter(
                  (link) => link.kind === "mention" && link.source === item.id,
                )
                .map((link) => link.target),
            ),
          },
          {
            title: "Citada por",
            items: list(
              links
                .filter(
                  (link) => link.kind === "mention" && link.target === item.id,
                )
                .map((link) => link.source),
            ),
          },
        ]
      : [
          {
            title: "Nesta pasta",
            items: list(
              links
                .filter(
                  (link) => link.kind === "folder" && link.target === item.id,
                )
                .map((link) => link.source),
            ),
          },
        ];

  return (
    <aside
      className="notes-map__panel-relations"
      aria-label={getItemName(item)}
    >
      <header>
        {item.kind === "note" ? (
          <span className="notes-map__card-thumbnail">
            {item.note.hasThumbnail && (
              <img
                src={notesApi.thumbnailURL(item.note)}
                alt=""
                draggable={false}
              />
            )}
          </span>
        ) : (
          <span className="notes-map__relations-folder">{folderIcon}</span>
        )}
        <span className="notes-map__card-text">
          <strong>
            {getItemName(item)}
            {item.kind === "note" && item.note.isFavorite && (
              <span className="notes-map__card-star" title="Favorita">
                {starIcon}
              </span>
            )}
          </strong>
          <span className="notes-map__card-detail">
            {item.kind === "note" && item.note.isDaily
              ? calendarIcon
              : folderIcon}
            {isCurrent ? "Esta nota · " : ""}
            {item.kind === "note" && item.note.isDaily
              ? "Notas Diárias"
              : folderPath ?? "Minhas notas"}
          </span>
        </span>
        <button
          type="button"
          className="notes-map__relations-close"
          onClick={onClose}
          aria-label="Ver todas"
          title="Ver todas (Esc)"
        >
          {CloseIcon}
        </button>
      </header>
      {item.kind === "note" && (
        <button
          type="button"
          className="notes-map__relations-open"
          onClick={() => onOpen(item.note)}
          title="Ou clique de novo na nota"
        >
          {isCurrent ? "Voltar para esta nota" : "Abrir nota"}
        </button>
      )}
      <div className="notes-map__relations-lists">
        {sections.map((section) => (
          <section key={section.title}>
            <h3>
              {section.title} <span>{section.items.length}</span>
            </h3>
            {section.items.length ? (
              <ul>
                {section.items.map((other) => (
                  <li key={other.id}>
                    <button type="button" onClick={() => onPick(other.id)}>
                      {other.kind === "folder" ? (
                        folderIcon
                      ) : (
                        <i className="notes-map__relations-dot" />
                      )}
                      <span>{getItemName(other)}</span>
                      {other.kind === "note" && other.note.isFavorite && (
                        <span className="notes-map__card-star">{starIcon}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Nenhuma</p>
            )}
          </section>
        ))}
      </div>
    </aside>
  );
};
