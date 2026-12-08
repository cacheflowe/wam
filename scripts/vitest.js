/**
 * Launch vitest with a normalized Windows drive letter.
 *
 * When the shell's cwd is `d:\...` (lowercase, as VS Code opens folders), vitest
 * loads its own modules twice under `d:/` and `D:/`. The test file then gets a
 * runner copy that was never initialized, and every suite fails with
 * "TypeError: Cannot read properties of undefined (reading 'config')" at describe().
 * Re-spawning with an uppercase drive letter keeps a single module instance.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase());
const bin = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url)).replace(/^[a-z]:/, (d) =>
  d.toUpperCase(),
);

const child = spawn(process.execPath, [bin, ...process.argv.slice(2)], { cwd, stdio: "inherit" });
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
