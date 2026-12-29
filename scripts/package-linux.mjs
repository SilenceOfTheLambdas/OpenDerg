import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

// Fedora's WebKit helpers can be outside the paths discovered by linuxdeploy.
const prefix = resolve(process.env.WEBKIT_PREFIX || "/usr");
const files = {};
for (const relative of [
  ...["WebKitNetworkProcess", "WebKitWebProcess", "WebKitGPUProcess"].map(
    (name) => "libexec/webkit2gtk-4.1/" + name,
  ),
  "lib64/webkit2gtk-4.1/injected-bundle/libwebkit2gtkinjectedbundle.so",
]) {
  const source = resolve(prefix, relative);
  if (existsSync(source)) files["usr/" + relative] = source;
}
const config = JSON.stringify({ bundle: { linux: { appimage: { files } } } });
const command = spawnSync(
  "tauri",
  ["build", "--config", config, "--bundles", "rpm,appimage"],
  { stdio: "inherit" },
);
if (command.error) throw command.error;
process.exitCode = command.status ?? 1;
