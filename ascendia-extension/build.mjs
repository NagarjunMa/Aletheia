import * as esbuild from "esbuild";
import { access, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { parseDevApiOrigin } from "./lib/api-origin.js";

const isWatch = process.argv.includes("--watch");
const artifactDir = process.argv
  .find((argument) => argument.startsWith("--artifact-dir="))
  ?.slice("--artifact-dir=".length);
const devArgument = process.argv
  .find((argument) => argument.startsWith("--dev-api-origin="))
  ?.slice("--dev-api-origin=".length);
const devApiOrigin =
  devArgument === undefined ? null : parseDevApiOrigin(devArgument);
if (devArgument !== undefined && !devApiOrigin) {
  console.error(
    "--dev-api-origin must be a plain https origin that is not production, for example https://my-preview.vercel.app",
  );
  process.exit(1);
}
// A development build is never the store artifact and never lands in dist/.
if (devApiOrigin && artifactDir) {
  console.error("--dev-api-origin cannot be combined with --artifact-dir.");
  process.exit(1);
}
const outdir = devApiOrigin ? "dist-dev" : artifactDir || "dist";

const buildOptions = {
  entryPoints: [
    "background/service-worker.js",
    "content/linkedin-reader.js",
    "content/auto-filler.js",
    "content/auth-bridge.js",
    "popup/popup.js",
    "settings/settings.js",
  ],
  bundle: true,
  outdir,
  format: "iife",
  target: "chrome120",
  sourcemap: !artifactDir,
  logLevel: "info",
  // Empty in every build except a development build; see lib/api-origin.js.
  define: { __ALETHEIA_DEV_API_ORIGIN__: JSON.stringify(devApiOrigin ?? "") },
};

const staticPaths = [
  "manifest.json",
  "popup/popup.html",
  "popup/popup.css",
  "settings/settings.html",
  "settings/settings.css",
  "icons",
  "assets",
];

const requiredBuildFiles = [
  "manifest.json",
  ...buildOptions.entryPoints,
  "popup/popup.html",
  "popup/popup.css",
  "settings/settings.html",
  "settings/settings.css",
  "icons/icon-16.png",
  "icons/icon-32.png",
  "icons/icon-48.png",
  "icons/icon-128.png",
];

async function copyStaticFiles() {
  await Promise.all(
    staticPaths.map((source) =>
      cp(source, `${outdir}/${source}`, { recursive: true }),
    ),
  );
}

/** Lets a development build reach its one extra address, and names it as such. */
async function markDevelopmentManifest() {
  if (!devApiOrigin) return;
  const path = `${outdir}/manifest.json`;
  const manifest = JSON.parse(await readFile(path, "utf8"));
  manifest.name = `${manifest.name} (Development)`.slice(0, 75);
  manifest.host_permissions = [
    ...manifest.host_permissions,
    `${devApiOrigin}/*`,
  ];
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `Development build for ${devApiOrigin} written to ${outdir}/. Load it unpacked; never upload it to the store.`,
  );
}

async function verifyLoadableBuild() {
  await Promise.all(
    requiredBuildFiles.map((file) => access(`${outdir}/${file}`)),
  );
}

if (isWatch) {
  await mkdir(outdir, { recursive: true });
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
  await copyStaticFiles();
  await markDevelopmentManifest();
  await verifyLoadableBuild();
  console.log("Watching for changes...");
} else {
  if (!artifactDir) await rm(outdir, { recursive: true, force: true });
  await mkdir(outdir, { recursive: true });
  await esbuild.build(buildOptions);
  await copyStaticFiles();
  await markDevelopmentManifest();
  await verifyLoadableBuild();
}
