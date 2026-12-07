/*
 * Scenario N7: ADR 0009 "next step 2" — reach the Windows 98 Startup Menu with F8,
 * boot "Command prompt only", write C:\WINDOWS\WINSTART.BAT so the *title's own
 * SETUP.EXE* runs at the next GUI start, then `win`. No shell automation, no Run
 * dialog, no mouse. Text-mode state is read with get_text_screen() (which only
 * works while the guest is in text mode — see the trap in research/win9x-notes.md),
 * graphical state with pixel assertions.
 *
 * Env: CD_URL CD_SIZE F8_SECONDS LABEL WINSTART SKIP_WIN
 */
import { makeInput } from "../input.mjs";

const BLUE = (s) => ["0,0,160", "0,0,240", "0,0,128", "16,16,160"].reduce(
  (a, k) => a + (s.top.find((t) => t.rgb === k)?.pct ?? 0), 0);

export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const in2 = makeInput(ctx, { gain: 1 });
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const LABEL = process.env.LABEL ?? "n7";
  const bat = process.env.WINSTART ?? "d:\\setup.exe";
  const t0 = Date.now();
  const el = () => ev(() => window.__spike.text());
  await launch({ page: "boot-v86.html" });

  // 1. cold boot with the disc already in the tray, F8 held down through POST
  await ev((o) => { setTimeout(() => window.__spike.boot(o), 0); },
    { mem: 128, cdrom: CD.url, cdromSize: CD.size });
  await ev((sec) => {
    window.__f8Count = 0;
    window.__f8 = setInterval(() => {
      if (!window.emulator) return;
      window.emulator.keyboard_send_scancodes([0x0A, 0xF0, 0x0A], 30);
      window.__f8Count++;
    }, sec * 1000 / 120);
  }, Number(process.env.F8_SECONDS ?? 12));
  let menu = null;
  for (let i = 0; i < 40; i++) {
    await ctx.page().waitForTimeout(1000);
    const s = await in2.stats();
    if (s.mode === "graphical" && BLUE(s) > 35) { menu = { at: Date.now() - t0, blue: BLUE(s) }; break; }
  }
  await ev(() => { clearInterval(window.__f8); });
  log(`F8 presses sent: ${await ev(() => window.__f8Count)}; startup menu: ${JSON.stringify(menu)}`);
  ctx.metrics.startupMenu = menu;
  await shot(`${LABEL}-0-startup-menu`);
  log("text screen:\n" + (await el()).replace(/\s+$/, "").slice(0, 2000));
  if (!menu) throw new Error("Startup Menu never appeared (no blue screen)");

  // 2. option 6 = Command prompt only
  await in2.key("6", 1, 1500);
  const tPrompt = Date.now();
  let prompt = null;
  for (let i = 0; i < 60; i++) {
    await ctx.page().waitForTimeout(3000);
    const t = await el();
    if (/C:[\\>]/i.test(t)) { prompt = { ms: Date.now() - tPrompt, tail: t.split("\n").filter(Boolean).slice(-6) }; break; }
  }
  log("prompt:", JSON.stringify(prompt));
  ctx.metrics.prompt = prompt;
  await shot(`${LABEL}-1-prompt`);
  if (!prompt) throw new Error("never reached a C:\\ prompt");

  // 3. write the launcher the installer will be started from, verify it, then start Windows
  const cmd = `echo ${bat} > c:\\windows\\winstart.bat`;
  await in2.typeFast(cmd, 25);
  await in2.key("enter", 1, 4000);
  await shot(`${LABEL}-2-written`);
  await in2.typeFast("type c:\\windows\\winstart.bat", 25);
  await in2.key("enter", 1, 3000);
  const t = await el();
  log("after writing winstart.bat:\n" + t.split("\n").filter(Boolean).slice(-10).join("\n"));
  ctx.metrics.winstartReadback = t.split("\n").filter(Boolean).slice(-6);
  await shot(`${LABEL}-3-readback`);
  if (process.env.SKIP_WIN) return;
  await in2.typeFast("win", 25);
  await in2.key("enter", 1, 5000);
  const d = await waitDesktop(420_000, 5000);
  ctx.metrics.guiUpMs = d.ms;
  log(`GUI up (teal ${d.tealPct}%) after ${(Date.now() - t0) / 1000} s total`);
  await shot(`${LABEL}-4-gui`);
  // the wizard needs a moment after WINSTART.BAT fires
  for (let i = 0; i < 6; i++) {
    await ctx.page().waitForTimeout(20_000);
    const s = await in2.stats();
    await shot(`${LABEL}-5-gui-${i}`);
    log(`gui ${i}`, JSON.stringify(s).slice(0, 140));
  }
  ctx.metrics.totalMs = Date.now() - t0;
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
}
