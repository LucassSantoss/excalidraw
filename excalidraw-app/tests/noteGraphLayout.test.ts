import {
  createLayoutNodes,
  createSimulation,
  getDegrees,
  getNeighborhood,
  getNodeRadius,
  settle,
} from "../notes/noteGraphLayout";

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

describe("map of the notes: layout", () => {
  const links = [
    { source: "a", target: "b" },
    { source: "b", target: "c" },
    { source: "d", target: "b" },
  ];

  it("sizes the notes by how many links they have", () => {
    const degrees = getDegrees(links);
    expect(Object.fromEntries(degrees)).toEqual({ a: 1, b: 3, c: 1, d: 1 });
    const nodes = createLayoutNodes(["a", "b", "c", "d", "e"], links);
    const radius = (id: string) => nodes.find((n) => n.id === id)!.radius;
    expect(radius("b")).toBeGreaterThan(radius("a"));
    expect(radius("e")).toBe(getNodeRadius(0));
    expect(getNodeRadius(1000)).toBe(13);
  });

  it("starts the same way each time, and where the notes were", () => {
    const first = createLayoutNodes(["a", "b", "c"], links);
    const again = createLayoutNodes(["c", "a", "b"], links);
    expect(again).toEqual(first);

    const previous = new Map([
      ["a", { x: 500, y: 500 }],
      ["b", { x: -40, y: 10 }],
    ]);
    const nodes = createLayoutNodes(["a", "b", "c"], links, previous);
    expect(nodes.find((n) => n.id === "a")).toMatchObject({ x: 500, y: 500 });
    // a new note starts next to a note it's linked to
    expect(
      distance(nodes.find((n) => n.id === "c")!, { x: -40, y: 10 }),
    ).toBeLessThan(20);
  });

  it("settles with linked notes close and none overlapping", () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    const nodes = createLayoutNodes(ids, links);
    const simulation = createSimulation(nodes, links);
    settle(simulation, 600);
    expect(simulation.tick()).toBe(false);
    const byId = new Map(nodes.map((node) => [node.id, node]));
    for (const { source, target } of links) {
      expect(distance(byId.get(source)!, byId.get(target)!)).toBeLessThan(180);
    }
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        expect(distance(nodes[i], nodes[j])).toBeGreaterThan(
          nodes[i].radius + nodes[j].radius,
        );
      }
    }
    for (const node of nodes) {
      expect(Number.isFinite(node.x) && Number.isFinite(node.y)).toBe(true);
    }
  });

  it("keeps a note held by the pointer where it is", () => {
    const nodes = createLayoutNodes(["a", "b"], links);
    nodes[0].pinned = true;
    nodes[0].x = 300;
    nodes[0].y = -200;
    const simulation = createSimulation(nodes, links);
    settle(simulation, 100);
    expect(nodes[0]).toMatchObject({ x: 300, y: -200 });
  });

  it("finds the notes around a note, both directions", () => {
    const more = [...links, { source: "c", target: "x" }];
    expect([...getNeighborhood("a", more, 1)].sort()).toEqual(["a", "b"]);
    expect([...getNeighborhood("a", more, 2)].sort()).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect([...getNeighborhood("lonely", more)]).toEqual(["lonely"]);
  });
});
