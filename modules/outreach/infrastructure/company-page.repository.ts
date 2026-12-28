import { lookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, type LookupFunction } from "node:net";
import { publicPageUrl } from "@/modules/grounding/application/company-context";

/**
 * Reads one public web page a user linked. The address is user input, so the request can only
 * reach public hosts: every resolved address is checked in the same lookup the connection uses,
 * each redirect is checked again, and the size, time and content type are bounded.
 */
const MAX_REDIRECTS = 3;
const MAX_PAGE_BYTES = 400_000;
const PAGE_TIMEOUT_MS = 5_000;

const reserved = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  reserved.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  // Covers "::", "::1" and the old IPv4-compatible form such as ::127.0.0.1.
  ["::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2002::", 16],
  ["fec0::", 10],
  ["64:ff9b::", 96],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  reserved.addSubnet(network, prefix, "ipv6");

/** True for an address on the public internet. */
export function publicAddress(address: string, family: number) {
  return !reserved.check(address, family === 6 ? "ipv6" : "ipv4");
}

/** Resolves a host and refuses it when any of its addresses is private, loopback or reserved. */
const publicLookup = ((hostname, options, callback) => {
  const settings = typeof options === "object" ? options : {};
  lookup(hostname, { ...settings, all: true }, (error, addresses) => {
    const list = addresses as LookupAddress[] | undefined;
    const failure =
      error ??
      (!list?.length ||
      list.some(({ address, family }) => !publicAddress(address, family))
        ? new Error("COMPANY_PAGE_ADDRESS_REFUSED")
        : null);
    const done = callback as (..._values: unknown[]) => void;
    if (failure) done(failure);
    else if (settings.all) done(null, list);
    else done(null, list![0]!.address, list![0]!.family);
  });
}) as LookupFunction;

type PageResponse = { page: string } | { redirect: string } | undefined;

function readOnce(url: URL, signal: AbortSignal) {
  return new Promise<PageResponse>((resolve) => {
    const call = request(
      url,
      {
        method: "GET",
        lookup: publicLookup,
        signal,
        timeout: PAGE_TIMEOUT_MS,
        headers: {
          // Generic: nothing about the user or this product leaves with the request.
          "user-agent": "Mozilla/5.0 (compatible; page-reader)",
          accept: "text/html,text/plain;q=0.8",
          "accept-encoding": "identity",
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (status >= 300 && status < 400 && location) {
          response.resume();
          return resolve({ redirect: location });
        }
        const type = response.headers["content-type"] ?? "";
        if (status !== 200 || !/^text\/(?:html|plain)\b/iu.test(type)) {
          response.resume();
          return resolve(undefined);
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () =>
          resolve({ page: Buffer.concat(chunks).toString("utf8") });
        response.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          // The start of a page says what the company does; the rest is not needed.
          if (size >= MAX_PAGE_BYTES) {
            finish();
            call.destroy();
          }
        });
        response.on("end", finish);
        response.on("error", () => resolve(undefined));
      },
    );
    call.on("timeout", () => call.destroy());
    call.on("error", () => resolve(undefined));
    call.end();
  });
}

/** The page's raw text, or undefined when it cannot be read safely. Never throws. */
export async function fetchCompanyPage(
  url: URL,
  signal: AbortSignal,
): Promise<string | undefined> {
  let current: URL | undefined = url;
  for (let hop = 0; current && hop <= MAX_REDIRECTS; hop++) {
    const result: PageResponse = await readOnce(current, signal);
    if (!result) return undefined;
    if ("page" in result) return result.page;
    let next: URL;
    try {
      next = new URL(result.redirect, current);
    } catch {
      return undefined;
    }
    current = publicPageUrl(next.href);
  }
  return undefined;
}
