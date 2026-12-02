// electron-builder afterPack hook: copy the CLI package (.build/cli, from build.ts) into the app resources as cli/.
// extraResources does not copy node_modules folders, and the CLI needs its node_modules.
// afterPack runs before the signature, so the signature includes these files.
const { cpSync, existsSync } = require("node:fs");
const { join } = require("node:path");
import type { AfterPackContext } from "electron-builder";

exports.default = async function afterPack(context: AfterPackContext) {
  const src = join(__dirname, ".build", "cli");
  if (!existsSync(src)) throw new Error('.build/cli is missing. Build with "node build.ts mac" or "node build.ts win".');
  const resources = context.electronPlatformName === "darwin"
    ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
    : join(context.appOutDir, "resources");
  // verbatimSymlinks: keep the relative links (dugite git) as they are.
  cpSync(src, join(resources, "cli"), { recursive: true, verbatimSymlinks: true });
};
