/* debug tool: reopen the spike profile and poll the on-screen counter. */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const PROFILE = path.join(here, ".profiles/p1");
const offline = process.argv.includes("--offline");
const port = Number(readFileSync(path.join(here, "shots/port.txt"), "utf8").trim());
const origin = `http://127.0.0.1:${port}`;

let child = null;
if (!offline) {
  child = spawn(process.execPath, [path.join(here, "server.mjs")], {
    env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((r) => child.stdout.on("data", (d) => { if (String(d).includes("SPIKE_PORT")) r(); }));
}

const ctx = await chromium.launchPersistentContext(PROFILE, {
  headless: true, args: ["--enable-unsafe-swiftshader"], viewport: { width: 1024, height: 768 },
});
const page = ctx.pages()[0] ?? await ctx.newPage();
if (offline) await ctx.route("**", (r) => r.abort());
await page.goto(origin + "/index.html", { waitUntil: "commit" });
await page.waitForFunction(() => window.__spike?.phase === "ready", null, { timeout: 90000 });
for (let i = 0; i < 10; i++) {
  const p = await page.evaluate(() => window.__spike.probe());
  const f = await page.evaluate(() => window.__spike.readSaveDat());
  console.log(i, p.digits, "bg", p.bg.join(","), "save", JSON.stringify(f.text ?? f.tried?.[0]));
  if (i === 4 && process.argv.includes("--space")) {
    await page.evaluate(() => window.__spike.pressSpace());
    console.log("   (injected one space)");
  }
  await page.waitForTimeout(700);
}
const tree = await page.evaluate(() => window.__spike.fsTree());
console.log("fsTree", JSON.stringify(tree).slice(0, 400));
await ctx.close();
child?.kill();
