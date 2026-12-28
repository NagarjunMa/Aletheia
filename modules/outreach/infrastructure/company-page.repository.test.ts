import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

const { request, lookup } = vi.hoisted(() => ({
  request: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock("node:https", () => ({ request }));
vi.mock("node:dns", () => ({ lookup }));
import { fetchCompanyPage, publicAddress } from "./company-page.repository";

type Reply = {
  status: number;
  type?: string;
  location?: string;
  body?: string;
};
/** Each call to https.request answers with the next reply. No network is reached. */
function serve(...replies: Reply[]) {
  request.mockImplementation((_url, _options, onResponse) => {
    const call = Object.assign(new EventEmitter(), {
      end() {
        const reply = replies.shift()!;
        const response = Object.assign(new EventEmitter(), {
          statusCode: reply.status,
          headers: {
            ...(reply.type ? { "content-type": reply.type } : {}),
            ...(reply.location ? { location: reply.location } : {}),
          },
          resume: vi.fn(),
        });
        onResponse(response);
        if (reply.body !== undefined) {
          response.emit("data", Buffer.from(reply.body));
          response.emit("end");
        }
      },
      destroy: vi.fn(),
    });
    return call;
  });
}
const signal = () => new AbortController().signal;
const page = (url: string) => fetchCompanyPage(new URL(url), signal());

afterEach(() => {
  request.mockReset();
  lookup.mockReset();
});

describe("publicAddress", () => {
  it("refuses private, loopback, link-local and reserved addresses", () => {
    for (const address of [
      "10.1.2.3",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "192.168.1.1",
      "100.64.0.1",
      "0.0.0.0",
    ])
      expect(publicAddress(address, 4), address).toBe(false);
    for (const address of [
      "::",
      "::1",
      "::127.0.0.1",
      "fd00::1",
      "fe80::1",
      "fec0::1",
      "::ffff:10.0.0.1",
      "::ffff:169.254.169.254",
      "64:ff9b::7f00:1",
      "64:ff9b:1::7f00:1",
      "2002:7f00:1::1",
      "2001::1",
      "100::1",
    ])
      expect(publicAddress(address, 6), address).toBe(false);
    expect(publicAddress("93.184.216.34", 4)).toBe(true);
    expect(publicAddress("2606:2800:220:1:248:1893:25c8:1946", 6)).toBe(true);
  });
});

describe("fetchCompanyPage", () => {
  it("returns an html page and sends nothing that identifies the user", async () => {
    serve({ status: 200, type: "text/html; charset=utf-8", body: "<p>Hi</p>" });
    expect(await page("https://northwind.example.com/")).toBe("<p>Hi</p>");
    const [, options] = request.mock.calls[0]!;
    expect(Object.keys(options.headers).sort()).toEqual([
      "accept",
      "accept-encoding",
      "user-agent",
    ]);
    expect(options.method).toBe("GET");
  });

  it("checks every resolved address in the lookup the connection uses", async () => {
    serve({ status: 200, type: "text/html", body: "ok" });
    await page("https://northwind.example.com/");
    const guarded = request.mock.calls[0]![1].lookup as (
      ..._values: unknown[]
    ) => void;
    const resolveTo = (addresses: object[]) =>
      lookup.mockImplementation((_host, _options, done) =>
        done(null, addresses),
      );
    const outcome = () =>
      new Promise<unknown[]>((resolve) =>
        guarded("northwind.example.com", {}, (...values: unknown[]) =>
          resolve(values),
        ),
      );
    resolveTo([{ address: "93.184.216.34", family: 4 }]);
    expect(await outcome()).toEqual([null, "93.184.216.34", 4]);
    // One private address among public ones is enough to refuse the host.
    resolveTo([
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.5", family: 4 },
    ]);
    expect((await outcome())[0]).toBeInstanceOf(Error);
    resolveTo([{ address: "::1", family: 6 }]);
    expect((await outcome())[0]).toBeInstanceOf(Error);
  });

  it("follows a redirect to a public page and refuses one to a private host", async () => {
    serve(
      { status: 301, location: "/about" },
      { status: 200, type: "text/html", body: "about" },
    );
    expect(await page("https://northwind.example.com/")).toBe("about");
    expect(String(request.mock.calls[1]![0])).toBe(
      "https://northwind.example.com/about",
    );
    request.mockClear();
    serve({ status: 302, location: "https://169.254.169.254/latest" });
    expect(await page("https://northwind.example.com/")).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("stops after three redirects", async () => {
    serve(
      ...Array.from({ length: 5 }, () => ({ status: 302, location: "/next" })),
    );
    expect(await page("https://northwind.example.com/")).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(4);
  });

  it("refuses an error status and content that is not a text page", async () => {
    serve({ status: 404, type: "text/html", body: "missing" });
    expect(await page("https://northwind.example.com/")).toBeUndefined();
    serve({ status: 200, type: "application/pdf", body: "%PDF" });
    expect(await page("https://northwind.example.com/")).toBeUndefined();
  });

  it("stops reading a page that is too large", async () => {
    serve({ status: 200, type: "text/html", body: "a".repeat(500_000) });
    const result = await page("https://northwind.example.com/");
    expect(result?.length).toBe(500_000);
    expect(request.mock.results[0]!.value.destroy).toHaveBeenCalled();
  });

  it("returns nothing when the connection fails", async () => {
    request.mockImplementation(() => {
      const call = Object.assign(new EventEmitter(), {
        end: () => call.emit("error", new Error("ECONNRESET")),
        destroy: vi.fn(),
      });
      return call;
    });
    expect(await page("https://northwind.example.com/")).toBeUndefined();
  });
});
