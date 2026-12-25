import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = join(__dirname);
const DEV = "https://preview-example.vercel.app";
const bundles = [
  "background/service-worker.js",
  "popup/popup.js",
  "settings/settings.js",
];
const build = (...args: string[]) =>
  execFileSync("node", ["build.mjs", ...args], { cwd: root, stdio: "pipe" });
const source = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const temp: string[] = [];

afterAll(() => {
  for (const dir of temp) rmSync(dir, { recursive: true, force: true });
  rmSync(join(root, "dist-dev"), { recursive: true, force: true });
});

describe("extension builds", () => {
  it("keeps the store artifact locked to production", () => {
    const dir = mkdtempSync(join(tmpdir(), "aletheia-store-"));
    temp.push(dir);
    build(`--artifact-dir=${dir}`);
    const manifest = JSON.parse(
      readFileSync(join(dir, "manifest.json"), "utf8"),
    );
    expect(manifest).toEqual(source);
    expect(manifest.host_permissions.join(" ")).not.toMatch(/vercel\.app/u);
    for (const file of bundles) {
      const code = readFileSync(join(dir, file), "utf8");
      expect(code).not.toContain("vercel.app");
      expect(code).not.toContain("__ALETHEIA_DEV_API_ORIGIN__");
    }
  });

  it("writes a development build to its own folder with one extra address", () => {
    build(`--dev-api-origin=${DEV}`);
    const manifest = JSON.parse(
      readFileSync(join(root, "dist-dev/manifest.json"), "utf8"),
    );
    expect(manifest.name).toMatch(/\(Development\)$/u);
    expect(manifest.host_permissions).toEqual([
      ...source.host_permissions,
      `${DEV}/*`,
    ]);
    expect(manifest.version).toBe(source.version);
    for (const file of bundles)
      expect(readFileSync(join(root, "dist-dev", file), "utf8")).toContain(DEV);
  });

  it.each([
    [["--dev-api-origin=http://preview-example.vercel.app"]],
    [["--dev-api-origin=https://www.aletheia.live"]],
    [[`--dev-api-origin=${DEV}/path`]],
    [[`--dev-api-origin=${DEV}`, "--artifact-dir=/tmp/never-used"]],
  ])("refuses %j", (args) => {
    expect(() => build(...args)).toThrow();
  });
});
