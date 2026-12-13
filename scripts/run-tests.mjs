// Test runner wrapper: identical suite/exit code, but on failure in CI it
// also emits GitHub ::error:: annotations naming the failing tests, so a
// red run is diagnosable from the annotations API without log access.
import { spawn } from "node:child_process";

const child = spawn("npx", ["tsx", "--test", ...process.argv.slice(2).length ? process.argv.slice(2) : ["tests/*.test.ts"]], {
  stdio: ["inherit", "pipe", "pipe"],
  shell: process.platform === "win32",
});
let out = "";
for (const stream of [child.stdout, child.stderr]) {
  stream.on("data", (d) => { out += d; process.stdout.write(d); });
}
child.on("close", (code) => {
  if (code !== 0 && process.env.GITHUB_ACTIONS) {
    const lines = out.split("\n");
    const idx = lines.findIndex((l) => /not ok/.test(l));
    const failing = idx >= 0 ? lines.slice(Math.max(0, idx - 5), idx + 60) : lines.filter((l) => /✖|failing tests/i.test(l)).slice(0, 20);
    const detail = (failing.length ? failing : lines.slice(-30)).join("\n").slice(0, 6000);
    const esc = detail.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
    console.log(`::error title=FogRescue test failures::${esc}`);
  }
  process.exit(code ?? 1);
});
