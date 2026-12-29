import { test, expect } from "@playwright/test";
test("drafts, attention, approval and explicit submission", async ({
  page,
}) => {
  page.on("pageerror", (e) => console.log(e.message));
  await page.goto("/");
  const choices = page.locator(".choice");
  await expect(choices).toHaveCount(3);
  await expect(page.locator(".canvas canvas")).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/studio.png" });
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  await choices.nth(1).click();
  await page.getByPlaceholder("Add a comment (optional)").fill("More haze");
  await page.locator(".composer textarea").fill("Saved draft");
  await page.getByText("Character controller", { exact: true }).click();
  await expect(page.locator(".permission")).toBeVisible();
  await page.getByRole("button", { name: "Deny" }).click();
  await expect(page.locator(".resolved")).toContainText("Denied");
  await page.keyboard.press("Control+j");
  await expect(page.locator(".composer textarea")).toHaveValue("Saved draft");
  await expect(choices.nth(1)).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Continue" }).click();
  await choices.first().click();
  await choices.last().click();
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.locator(".resolved")).toContainText(
    "Moonlit teal — More haze",
  );
  await expect(page.locator(".resolved")).toContainText(
    "Drifting fog, Distant birds",
  );
  await expect(page.locator(".readyline")).toContainText(
    "Ready for your next task",
  );
  await page.getByText("Example · Exit").click();
  await page.screenshot({ path: "test-results/welcome.png" });
});
test("canvas note, undo, redo and search", async ({ page }) => {
  await page.goto("/");
  await page.locator('button[title^="note"]').click();
  await page.locator(".canvas canvas").click({ position: { x: 120, y: 140 } });
  await page.getByPlaceholder("Write here…").fill("Pixel art");
  await page.getByRole("button", { name: "Save" }).click();
  for (const title of ["Undo", "Redo", "Search messages"])
    await page.locator('button[title="' + title + '"]').click();
  await page.getByPlaceholder("Search this conversation").fill("towers");
  await expect(page.locator("article.agent")).toBeVisible();
  await expect(page.locator("article.user")).not.toBeVisible();
});

test("long transcripts stay virtualized and searchable", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".choice")).toHaveCount(3);
  await page.evaluate(async () => {
    const model = await import("/src/model.ts");
    const msgs = Array.from({ length: 10000 }, (_, i) => ({
      id: "m" + i,
      time: Date.now(),
      kind: "agent",
      text: "Scene update number " + i + " •",
    }));
    model.set({ chats: { ...model.get().chats, sample2: msgs } });
  });
  await page.getByText("Forest ambience", { exact: true }).click();
  await expect(page.getByText("Scene update number 9999 •")).toBeVisible();
  expect(await page.locator("article.agent").count()).toBeLessThan(70);
  await page.locator('button[title="Search messages"]').click();
  await page.getByPlaceholder("Search this conversation").fill("number 247 •");
  await expect(page.locator("article.agent")).toHaveCount(1);
  await expect(page.locator("article.agent")).toContainText("247");
});

test("cycles individual requests within a task and keeps approvals explicit", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".choice")).toHaveCount(3);
  await page.evaluate(async () => {
    const m = await import("/src/model.ts");
    const { data, chats } = structuredClone(m.get());
    data.tasks[0].pending.push("another");
    data.tasks[1].pending = [];
    chats.sample0.push(
      ...Array.from({ length: 70 }, (_, i) => ({
        id: "x" + i,
        kind: "agent",
        time: Date.now(),
        text: "Progress " + i,
      })),
      {
        id: "another",
        kind: "approval",
        status: "pending",
        time: Date.now(),
        operation: "Bash",
        details: { input: { command: "godot --version" } },
      },
    );
    m.set({ data, chats });
  });
  await page.keyboard.press("Control+j");
  await expect(page.locator("[data-request=q0]")).toBeInViewport();
  await page.keyboard.press("Control+j");
  await expect(page.locator("[data-request=another]")).toBeInViewport();
  await expect(
    page.getByText("godot --version", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("button", { name: "Allow once" })).toBeVisible();
  await page.getByRole("button", { name: "Deny" }).click();
  await page.getByRole("button", { name: /Jump to question/ }).click();
  await expect(page.locator("[data-request=q0]")).toBeInViewport();
});
test("can transfer context to a hidden conversation without sending it", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator(".composer textarea").fill("Check this");
  await page.locator('button[title="Toggle chat"]').click();
  await expect(page.locator(".composer textarea")).toHaveCount(0);
  await page.evaluate(async () => {
    const m = await import("/src/model.ts");
    m.compose("sample0", "Runtime: score = 27");
  });
  await expect(page.locator(".composer textarea")).toHaveValue(
    "Check this\nRuntime: score = 27",
  );
  await expect(page.locator("[data-request=q0]")).toBeVisible();
});

test("loads rich formatting and highlighted Godot code on demand", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".choice")).toHaveCount(3);
  await page.evaluate(async () => {
    const m = await import("/src/model.ts");
    const { chats } = m.get();
    m.set({
      chats: {
        ...chats,
        sample0: [
          {
            id: "code",
            kind: "agent",
            time: Date.now(),
            text: "**Scene**\n\n```gdscript\nvar speed = 10\n```",
          },
        ],
      },
    });
  });
  await expect(page.locator("article strong")).toHaveText("Scene");
  await expect(page.locator("pre code .hljs-number")).toHaveText("10");
  await expect(page.getByTitle("Copy code")).toBeVisible();
});

test("model, mode and effort are chosen under the composer", async ({
  page,
}) => {
  await page.goto("/");
  const model = page.getByLabel("Model", { exact: true });
  const mode = page.getByLabel("Mode", { exact: true });
  const effort = page.getByLabel("Thinking effort");
  // Settings are locked while an agent is waiting on a request.
  await expect(mode).toBeDisabled();
  await page.getByText("Forest ambience", { exact: true }).click();
  await expect(mode).toHaveValue("manual");
  await mode.selectOption("plan");
  await effort.selectOption("high");
  await expect(mode).toHaveValue("plan");
  await expect(effort).toHaveValue("high");
  await expect(page.locator(".controls")).toContainText("72% left");
  await expect(page.locator(".limit.low")).toContainText("8% left");
  await page.screenshot({ path: "test-results/controls.png" });
  await model.selectOption("quick");
  await expect(effort).toHaveCount(0);
  await expect(mode.locator("option[value=auto]")).toBeDisabled();
});

test("an agent's page opens from the canvas and responds", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".canvas canvas")).toBeVisible();
  const box = (await page.locator(".canvas canvas").boundingBox())!;
  const camera = JSON.parse(
    (await page.evaluate(() => localStorage.getItem("camerasample0"))) ||
      "null",
  ) || { x: 0, y: 0, z: 1 };
  // Centre of the sample file card, in board coordinates.
  await page.mouse.dblclick(
    box.x + camera.x + 867 * camera.z,
    box.y + camera.y + 360 * camera.z,
  );
  const frame = page.frameLocator(".artifact iframe");
  await frame.getByRole("button", { name: "Start game" }).click();
  await expect(frame.getByRole("button")).toHaveText("Loading the valley…");
  await expect(page.locator(".artifact iframe")).toHaveAttribute(
    "sandbox",
    "allow-scripts",
  );
  await page.screenshot({ path: "test-results/artifact.png" });
  await page.getByTitle("Close preview").click();
  await expect(page.locator(".artifact")).toHaveCount(0);
});

test("a message written during a turn is queued and can be taken back", async ({
  page,
}) => {
  await page.goto("/");
  const box = page.locator(".composer textarea");
  await box.fill("Then add fireflies");
  await page.getByRole("button", { name: "Queue message" }).click();
  await expect(page.locator(".queued")).toContainText("Then add fireflies");
  await expect(box).toHaveValue("");
  await page.locator(".queued").getByRole("button", { name: "Edit" }).click();
  await expect(box).toHaveValue("Then add fireflies");
  await expect(page.locator(".queued")).toHaveCount(0);
});

test("a console error can be handed to the agent", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Console" }).click();
  await page.getByRole("button", { name: "Errors" }).click();
  await page.getByRole("button", { name: "Fix this" }).click();
  await expect(page.locator(".composer textarea")).toHaveValue(
    /Node not found: Player\/Sword\n\s+at: player.gd:12/,
  );
});

test("canvas tool keys, drag selection and alignment", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator(".canvas canvas");
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(300);
  await page.keyboard.press("n");
  await expect(page.getByTitle("note · N")).toHaveClass("on");
  await page.keyboard.press("v");
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 75);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 5, box.y + box.height - 75, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(page.getByTitle("Align top")).toBeVisible();
});

test("an almost spent limit is called out", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "Only 8% weekly usage left",
  );
});

test("the design brief is kept and variations asks what to run", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTitle("Design brief").click();
  await page.getByRole("textbox").last().fill("Cosy pixel art");
  await page.getByRole("button", { name: "Save brief" }).click();
  await page.getByTitle("Design brief").click();
  await expect(page.getByRole("textbox").last()).toHaveValue("Cosy pixel art");
  await page.keyboard.press("Escape");
  await page.getByTitle("Variations").click();
  await expect(
    page.getByRole("button", { name: "Start 2 tasks" }),
  ).toBeVisible();
  await page.getByLabel("Codex attempts").fill("0");
  await expect(
    page.getByRole("button", { name: "Start 1 task" }),
  ).toBeVisible();
});

test("variations does not start agents in the example", async ({ page }) => {
  await page.goto("/");
  await page.getByTitle("Variations").click();
  await page.getByLabel("Name").fill("Title screen");
  await page.getByLabel("Request").fill("Draw a title screen");
  await page.getByRole("button", { name: "Start 2 tasks" }).click();
  await expect(page.getByText("This example is local.")).toBeVisible();
});

test("the canvas offers a build and the example explains why not", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTitle("Build game").click();
  await page.getByRole("button", { name: "Linux", exact: true }).click();
  await expect(page.getByText("This example is local.")).toBeVisible();
});

test("typing / suggests skills that the keyboard can pick", async ({
  page,
}) => {
  await page.goto("/");
  const box = page.locator(".composer textarea");
  await box.fill("/");
  const options = page
    .getByRole("listbox", { name: "Skills" })
    .getByRole("option");
  await expect(options).toHaveCount(3);
  await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
  await box.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await box.press("ArrowUp");
  await box.press("ArrowUp");
  await expect(options.nth(2)).toHaveAttribute("aria-selected", "true");
  await box.press("Enter");
  await expect(box).toHaveValue(/^[/$]playtest $/);
  await expect(page.getByRole("listbox", { name: "Skills" })).toBeHidden();
  await box.fill("/comp");
  await expect(options).toHaveCount(1);
  await box.press("Escape");
  await expect(page.getByRole("listbox", { name: "Skills" })).toBeHidden();
  await expect(box).toHaveValue("/comp");
});

test("tool steps fold, keeping failures in view", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Forest ambience").first().click();
  const steps = page.locator(".steps");
  await expect(steps.getByText("2 steps · edited 1 file")).toBeVisible();
  await expect(steps.getByText("Run the test suite")).toBeVisible();
  await expect(steps.getByText("Failed")).toBeVisible();
  await expect(steps.getByText("Notion · Query data sources")).toBeHidden();
  await steps.getByText("2 steps").click();
  await expect(steps.getByText("Notion · Query data sources")).toBeVisible();
});

test("a finished reply offers to play the game", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Forest ambience").first().click();
  await page.getByRole("button", { name: "Play game" }).click();
  await expect(page.getByText("This example is local.")).toBeVisible();
});
