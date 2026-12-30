// Run inside a staged workspace. Produce standalone Firebase input without
// changing source manifests or re-resolving the frontend dependency tree.
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
const destination = process.argv[2];
if (!destination) throw new Error("Usage: node scripts/deploy/prepare-web.mjs DESTINATION");
mkdirSync(destination, { recursive: true });
const excluded = new Set(["node_modules", ".next", "out", "build"]);
cpSync("apps/web", destination, { recursive: true, filter: file => !excluded.has(basename(file)) && !basename(file).startsWith(".env") });
// The release build reuses the last release's Next.js cache, and webpack only
// rereads an installed package when its version changes. Put a hash of the shared
// code in its version, or the site is built against the previous release's copy.
const shared = mkdtempSync(join(tmpdir(), "yalies-shared-"));
cpSync("packages/shared", shared, { recursive: true, filter: file => basename(file) !== "node_modules" });
const hash = createHash("sha256");
for (const file of readdirSync(join(shared, "dist"), { recursive: true }).filter(file => file.endsWith(".js")).sort()) {
  hash.update(file).update(readFileSync(join(shared, "dist", file)));
}
const sharedManifest = JSON.parse(readFileSync(join(shared, "package.json"), "utf8"));
sharedManifest.version += `-build.${hash.digest("hex").slice(0, 12)}`;
writeFileSync(join(shared, "package.json"), JSON.stringify(sharedManifest, null, 2) + "\n");
const [packed] = JSON.parse(execFileSync("npm", ["pack", shared, "--json", "--pack-destination", resolve(destination)], { encoding: "utf8" }));
rmSync(shared, { recursive: true });
const manifest = JSON.parse(readFileSync("apps/web/package.json", "utf8"));
manifest.dependencies["yalies-shared"] = `file:./${packed.filename}`;
// Firebase Functions requires an exact runtime major, not the npm range "22.x".
manifest.engines = { ...manifest.engines, node: "22" };
delete manifest.scripts.prebuild;
delete manifest.scripts.predev;
const original = JSON.parse(readFileSync("package-lock.json", "utf8"));
const packages = {};
for (const [key, value] of Object.entries(original.packages)) {
  if (key.startsWith("node_modules/") && !value.link) packages[key] = value;
}
for (const [key, value] of Object.entries(original.packages)) {
  if (key.startsWith("apps/web/node_modules/")) packages[key.slice("apps/web/".length)] = value;
}
packages[""] = manifest;
packages["node_modules/yalies-shared"] = { version: packed.version, resolved: `file:${packed.filename}`, integrity: packed.integrity };
writeFileSync(resolve(destination, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
writeFileSync(resolve(destination, "package-lock.json"), JSON.stringify({ name: manifest.name, version: manifest.version, lockfileVersion: 3, requires: true, packages }, null, 2) + "\n");
