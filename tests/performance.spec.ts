import { test, expect } from "@playwright/test";

// Report timing samples separately from correctness checks. Headless Chromium
// benchmarks UI work, excluding the compositor, VNC server and native shell.
test("sample canvas, cached task and streaming input timings", async ({
  page,
}) => {
  test.skip(
    !process.env.OPENDERG_PROFILE,
    "Run with OPENDERG_PROFILE=1 to sample timings",
  );
  await page.goto("/");
  await expect(page.locator(".canvas canvas")).toBeVisible();
  await expect(page.locator(".choice")).toHaveCount(3);
  const samples = await page.evaluate(async () => {
    const m = await import("/src/model.ts");
    const frame = () =>
      new Promise<number>((resolve) => requestAnimationFrame(resolve));
    const canvas = document.querySelector(".canvas canvas")!;
    const rect = canvas.getBoundingClientRect();
    const time = await frame();
    for (let i = 0; i < 120; i++) {
      canvas.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: rect.x + 200,
          clientY: rect.y + 150,
          deltaY: i % 2 ? 80 : -80,
        }),
      );
      await frame();
    }
    const fps = 120000 / (performance.now() - time);
    const switches: number[] = [],
      inputs: number[] = [];
    for (let i = 0; i < 10; i++) {
      const start = performance.now();
      await m.select(i % 2 ? "sample2" : "sample1");
      await frame();
      await frame();
      switches.push(performance.now() - start);
    }
    const area =
      document.querySelector<HTMLTextAreaElement>(".composer textarea")!;
    area.focus();
    const update = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    const history = m.get().chats.sample2;
    for (let i = 1; i <= 40; i++) {
      const start = performance.now();
      m.set({
        chats: {
          ...m.get().chats,
          sample2: [
            ...history,
            {
              id: "stream",
              kind: "agent",
              time: Date.now(),
              text: "Streaming ".repeat(i),
            },
          ],
        },
      });
      update.call(area, "a".repeat(i));
      area.dispatchEvent(new Event("input", { bubbles: true }));
      await frame();
      await frame();
      inputs.push(performance.now() - start);
    }
    const p95 = (a: number[]) =>
      a.sort((a, b) => a - b)[Math.ceil(a.length * 0.95) - 1];
    return {
      switches,
      fps,
      taskSwitchP95: p95(switches),
      inputP95: p95(inputs),
      draft: area.value.length,
    };
  });
  console.log("Chromium UI sample", samples);
  expect(samples.draft).toBe(40);
  await expect(page.locator("article.agent").last()).toContainText("Streaming");
});
