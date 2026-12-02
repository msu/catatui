// electron-builder afterPack hook: copy the CLI package (.build/cli, from build.mjs) into the app resources as cli/.
// extraResources does not copy node_modules folders, and the CLI needs its node_modules.
// afterPack runs before the signature, so the signature includes these files.
const { cpSync, existsSync } = require("node:fs");
const { join } = require("node:path");

exports.default = async function afterPack(context) {
  const src = join(__dirname, ".build", "cli");
  if (!existsSync(src)) throw new Error('.build/cli is missing. Build with "node build.mjs mac" or "node build.mjs win".');
  const resources = context.electronPlatformName === "darwin"
    ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
    : join(context.appOutDir, "resources");
  // verbatimSymlinks: keep the relative links (dugite git) as they are.
  cpSync(src, join(resources, "cli"), { recursive: true, verbatimSymlinks: true });
};
