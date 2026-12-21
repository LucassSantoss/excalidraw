import {
  createWebImageRoutes,
  parseWebImageUrl,
} from "../notes-server/presentation/http/webImageRoutes.mts";

import type { RouteRequest } from "../notes-server/presentation/http/http.mts";

const request = (url: string, headers: Record<string, string> = {}) => {
  const res = {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: null as Buffer | null,
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    },
    end(body: Buffer) {
      this.body = body;
    },
  };
  return {
    res,
    route: {
      req: { url, headers },
      res,
      method: "GET",
    } as unknown as RouteRequest,
  };
};

const picture = new Uint8Array([137, 80, 78, 71]);

describe("pictures on the web for the cards (/api/web-image)", () => {
  it("brings a picture of another site", async () => {
    const fetchImpl = (async () =>
      new Response(picture, {
        headers: { "Content-Type": "image/png" },
      })) as unknown as typeof fetch;
    const { res, route } = request(
      "/api/web-image?url=https%3A%2F%2Fexemplo.com%2Fa.png",
      { "x-notes-app": "1" },
    );
    await createWebImageRoutes(fetchImpl)(route);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(Array.from(res.body!)).toEqual(Array.from(picture));
  });

  it("answers only the app", async () => {
    const { route } = request("/api/web-image?url=https://exemplo.com/a.png");
    await expect(createWebImageRoutes(fetch)(route)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("brings only pictures", async () => {
    const fetchImpl = (async () =>
      new Response("<html>", {
        headers: { "Content-Type": "text/html" },
      })) as unknown as typeof fetch;
    const { route } = request("/api/web-image?url=https://exemplo.com/", {
      "x-notes-app": "1",
    });
    await expect(createWebImageRoutes(fetchImpl)(route)).rejects.toMatchObject({
      status: 415,
    });
  });

  it("never asks this computer or its network", () => {
    for (const url of [
      "http://localhost:3000/x.png",
      "http://127.0.0.1/x.png",
      "http://192.168.0.10/x.png",
      "http://10.0.0.1/x.png",
      "http://[::1]/x.png",
      "file:///etc/passwd",
      "notaurl",
    ]) {
      expect(() => parseWebImageUrl(url)).toThrow();
    }
    expect(parseWebImageUrl("https://fcbarcelona.com/a.png").hostname).toBe(
      "fcbarcelona.com",
    );
  });
});
