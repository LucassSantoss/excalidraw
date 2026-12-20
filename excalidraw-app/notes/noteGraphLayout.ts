/**
 * Where the notes of the map go (see `NotesMap.tsx`): a small force layout,
 * like an Obsidian graph. Linked notes pull each other, every note pushes
 * the others away, and a weak pull keeps them all near the middle. Pure: no
 * DOM, the map runs it a few steps per frame.
 */

export type GraphLink = {
  source: string;
  target: string;
  /** how far apart they settle (default: `LINK_DISTANCE`) */
  distance?: number;
  /** how hard they pull each other, times the default */
  strength?: number;
};

export type LayoutNode = {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  /**
   * how wide the name under the note is: when set, notes keep their names
   * apart too, not only their dots
   */
  labelWidth?: number;
  /** held by the pointer: stays where it is */
  pinned: boolean;
};

/** how far apart two linked notes settle */
const LINK_DISTANCE = 150;
/** how hard the notes push each other away */
const CHARGE = 7500;
/** beyond this, two notes don't push each other anymore */
const CHARGE_REACH = 1100;
/** the pull towards the middle (keeps notes without links close by) */
const GRAVITY = 0.022;
/** the room kept between two notes */
const COLLIDE_PADDING = 34;
/** the speed kept from one step to the next */
const VELOCITY_KEEP = 0.6;
/** at each step the "heat" goes this much of the way to its target */
const ALPHA_DECAY = 0.0228;
/** colder than this, the layout has settled */
export const ALPHA_MIN = 0.002;

/**
 * From the dot to the bottom of the name under it, at the smallest size
 * names keep on the map (zoomed out, they shrink with it): set the width
 * at that size too
 */
export const LABEL_BELOW = 27;
/** the room kept between two names, across and up and down */
const LABEL_PADDING_X = 10;
const LABEL_PADDING_Y = 4;

/**
 * The box a note takes with its name under it (`null` without a name): the
 * middle and half of its width and height
 */
const getLabelBox = (node: LayoutNode) => {
  if (!node.labelWidth) {
    return null;
  }
  const below = LABEL_BELOW;
  return {
    x: node.x,
    y: node.y + below / 2,
    halfWidth: Math.max(node.radius, node.labelWidth / 2),
    halfHeight: node.radius + below / 2,
  };
};

/**
 * How far to push `b` away from `a` so that their boxes (dot + name) just
 * stop overlapping, along the line between them so that the notes spread
 * all around, not in a column (`null`: they don't overlap)
 */
const getLabelOverlap = (a: LayoutNode, b: LayoutNode) => {
  const boxA = getLabelBox(a);
  const boxB = getLabelBox(b);
  if (!boxA || !boxB) {
    return null;
  }
  const reachX = boxA.halfWidth + boxB.halfWidth + LABEL_PADDING_X;
  const reachY = boxA.halfHeight + boxB.halfHeight + LABEL_PADDING_Y;
  let dx = boxB.x - boxA.x;
  let dy = boxB.y - boxA.y;
  // how close they are, 1 being boxes touching
  let closeness = Math.max(Math.abs(dx) / reachX, Math.abs(dy) / reachY);
  if (closeness >= 1) {
    return null;
  }
  if (closeness < 0.05) {
    // (almost) the same place: apart in a direction of their own
    const angle = hashToUnit(a.id + b.id) * Math.PI * 2;
    dx = Math.cos(angle) * reachX * 0.05;
    dy = Math.sin(angle) * reachY * 0.05;
    closeness = Math.max(Math.abs(dx) / reachX, Math.abs(dy) / reachY);
  }
  const push = 1 / closeness - 1;
  return { x: dx * push, y: dy * push };
};

/** a note's size on the map, from how many links it has */
export const getNodeRadius = (degree: number) =>
  Math.min(13, 4 + 1.8 * Math.sqrt(degree));

/** a number from 0 to 1 for an id, the same every time */
const hashToUnit = (id: string) => {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 2 ** 32;
};

/** how many links each note has, both directions counted */
export const getDegrees = (links: readonly GraphLink[]) => {
  const degrees = new Map<string, number>();
  for (const { source, target } of links) {
    degrees.set(source, (degrees.get(source) ?? 0) + 1);
    degrees.set(target, (degrees.get(target) ?? 0) + 1);
  }
  return degrees;
};

/**
 * The notes with a starting place: the one they had (`previous`, e.g. the
 * last time the map was open), or else on a spiral around the middle, the
 * most linked first, so that the same notes start the same way each time
 */
export const createLayoutNodes = (
  ids: readonly string[],
  links: readonly GraphLink[],
  previous: ReadonlyMap<string, { x: number; y: number }> = new Map(),
): LayoutNode[] => {
  const degrees = getDegrees(links);
  const order = [...ids].sort(
    (a, b) =>
      (degrees.get(b) ?? 0) - (degrees.get(a) ?? 0) ||
      hashToUnit(a) - hashToUnit(b),
  );
  const golden = Math.PI * (3 - Math.sqrt(5));
  return order.map((id, index) => {
    const place = previous.get(id);
    // a new note next to one it's linked to, when that one has a place
    const neighbor = place
      ? undefined
      : links
          .map((link) =>
            link.source === id
              ? link.target
              : link.target === id
              ? link.source
              : null,
          )
          .map((other) => (other ? previous.get(other) : undefined))
          .find(Boolean);
    const angle = index * golden;
    const distance = 30 * Math.sqrt(index + 0.5);
    const jitter = (hashToUnit(id) - 0.5) * 20;
    return {
      id,
      x:
        place?.x ??
        (neighbor ? neighbor.x + jitter : Math.cos(angle) * distance),
      y:
        place?.y ??
        (neighbor ? neighbor.y - jitter : Math.sin(angle) * distance),
      vx: 0,
      vy: 0,
      radius: getNodeRadius(degrees.get(id) ?? 0),
      pinned: false,
    };
  });
};

export type Simulation = {
  nodes: LayoutNode[];
  /** how much the notes still move: 1 at the start, settles towards 0 */
  readonly alpha: number;
  /** wakes the layout up (dragging a note: keeps it warm until released) */
  reheat: (alpha?: number, target?: number) => void;
  /** one step; `false` once it has settled */
  tick: () => boolean;
};

export const createSimulation = (
  nodes: LayoutNode[],
  links: readonly GraphLink[],
  { alpha: startAlpha = 1 } = {},
): Simulation => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const degrees = getDegrees(links);
  const springs = links.flatMap(({ source, target, distance, strength }) => {
    const a = byId.get(source);
    const b = byId.get(target);
    if (!a || !b || a === b) {
      return [];
    }
    const degreeA = degrees.get(source) ?? 1;
    const degreeB = degrees.get(target) ?? 1;
    return [
      {
        a,
        b,
        // a note with many links isn't pulled as hard by each of them
        strength: (strength ?? 1) / Math.min(degreeA, degreeB),
        length: distance ?? LINK_DISTANCE,
        // the lighter note moves more
        bias: degreeA / (degreeA + degreeB),
      },
    ];
  });

  let alpha = startAlpha;
  let alphaTarget = 0;

  const tick = () => {
    alpha += (alphaTarget - alpha) * ALPHA_DECAY;
    if (alpha < ALPHA_MIN && alphaTarget === 0) {
      for (const node of nodes) {
        node.vx = 0;
        node.vy = 0;
      }
      return false;
    }

    for (const { a, b, strength, length, bias } of springs) {
      let dx = b.x + b.vx - a.x - a.vx;
      let dy = b.y + b.vy - a.y - a.vy;
      const distance = Math.hypot(dx, dy) || 1;
      const pull = ((distance - length) / distance) * alpha * strength * 0.5;
      dx *= pull;
      dy *= pull;
      b.vx -= dx * bias;
      b.vy -= dy * bias;
      a.vx += dx * (1 - bias);
      a.vy += dy * (1 - bias);
    }

    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        if (dx === 0 && dy === 0) {
          // same place: apart in a direction of their own
          const angle = hashToUnit(a.id + b.id) * Math.PI * 2;
          dx = Math.cos(angle) * 0.01;
          dy = Math.sin(angle) * 0.01;
        }
        const distanceSq = dx * dx + dy * dy;
        if (distanceSq > CHARGE_REACH * CHARGE_REACH) {
          continue;
        }
        const distance = Math.sqrt(distanceSq);
        const push = (CHARGE * alpha) / Math.max(distanceSq, 100);
        const px = (dx / distance) * push;
        const py = (dy / distance) * push;
        a.vx -= px;
        a.vy -= py;
        b.vx += px;
        b.vy += py;

        // names overlapping: apart, whatever the heat
        const labels = getLabelOverlap(a, b);
        if (labels) {
          a.vx -= labels.x * 0.2;
          a.vy -= labels.y * 0.2;
          b.vx += labels.x * 0.2;
          b.vy += labels.y * 0.2;
        }

        // overlapping: apart at once, whatever the heat
        const room = a.radius + b.radius + COLLIDE_PADDING;
        if (distance < room) {
          const overlap = ((room - distance) / distance) * 0.5;
          a.vx -= dx * overlap * 0.5;
          a.vy -= dy * overlap * 0.5;
          b.vx += dx * overlap * 0.5;
          b.vy += dy * overlap * 0.5;
        }
      }
    }

    for (const node of nodes) {
      node.vx -= node.x * GRAVITY * alpha;
      node.vy -= node.y * GRAVITY * alpha;
      if (node.pinned) {
        node.vx = 0;
        node.vy = 0;
        continue;
      }
      node.vx *= VELOCITY_KEEP;
      node.vy *= VELOCITY_KEEP;
      node.x += node.vx;
      node.y += node.vy;
    }
    return true;
  };

  return {
    nodes,
    get alpha() {
      return alpha;
    },
    reheat: (value = 0.3, target = 0) => {
      alpha = Math.max(alpha, value);
      alphaTarget = target;
    },
    tick,
  };
};

/** runs the layout until it settles (or `maxTicks`), e.g. without animation */
export const settle = (simulation: Simulation, maxTicks = 400) => {
  for (let i = 0; i < maxTicks && simulation.tick(); i++) {
    // keeps going
  }
};

/**
 * Moves notes whose names still overlap once the layout settled just enough
 * to part them (the dots alone don't keep long names apart)
 */
export const separateLabels = (
  nodes: readonly LayoutNode[],
  maxRounds = 80,
) => {
  for (let round = 0; round < maxRounds; round++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const overlap = getLabelOverlap(a, b);
        if (!overlap) {
          continue;
        }
        moved = true;
        // a held note stays; otherwise each moves half the way
        const shareA = a.pinned ? 0 : b.pinned ? 1 : 0.5;
        const shareB = 1 - shareA;
        a.x -= overlap.x * shareA;
        a.y -= overlap.y * shareA;
        b.x += overlap.x * shareB;
        b.y += overlap.y * shareB;
      }
    }
    if (!moved) {
      return;
    }
  }
};

/** the box around the notes, with their sizes */
export const getBounds = (nodes: readonly LayoutNode[]) => {
  if (!nodes.length) {
    return { minX: -1, minY: -1, maxX: 1, maxY: 1 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const { x, y, radius } = node;
    // with its name, when it has one: names at the edges show whole
    const box = getLabelBox(node);
    const halfWidth = box ? box.halfWidth : radius;
    minX = Math.min(minX, x - halfWidth);
    minY = Math.min(minY, y - radius);
    maxX = Math.max(maxX, x + halfWidth);
    maxY = Math.max(maxY, y + radius + (box ? LABEL_BELOW : 0));
  }
  return { minX, minY, maxX, maxY };
};

/**
 * The notes linked to `noteId`, up to `depth` links away (either
 * direction), itself included
 */
export const getNeighborhood = (
  noteId: string,
  links: readonly GraphLink[],
  depth = 2,
) => {
  const around = new Map<string, Set<string>>();
  for (const { source, target } of links) {
    around.set(source, (around.get(source) ?? new Set()).add(target));
    around.set(target, (around.get(target) ?? new Set()).add(source));
  }
  const found = new Set([noteId]);
  let frontier = [noteId];
  for (let level = 0; level < depth && frontier.length; level++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const other of around.get(id) ?? []) {
        if (!found.has(other)) {
          found.add(other);
          next.push(other);
        }
      }
    }
    frontier = next;
  }
  return found;
};
