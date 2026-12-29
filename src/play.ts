import { api, get, prefs, set, Task } from "./model";

export const displayDefaults = { size: "1280x720", fps: 60, software: false };

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Opens Live, starts the main scene and hands the player the controls. */
export async function playGame(t: Task) {
  const id = t.id;
  if (get().sample)
    throw Error("This example is local. Open a desktop project to play it.");
  set({ view: "Live" });
  window.dispatchEvent(new Event("showWorkspace"));
  let display = await api("display", { id });
  if (display?.dead) {
    await api("shutdown", { id });
    display = null;
  }
  if (!display) await api("launch", { id, ...prefs("live", displayDefaults) });
  window.dispatchEvent(new Event("displayChanged"));
  // A freshly started editor takes a while to answer.
  for (let tries = 0; ; tries++) {
    try {
      await api("godot", { id, action: "state" });
      break;
    } catch (e) {
      if (tries >= 90 || (await api("display", { id }))?.dead) throw e;
      await pause(700);
    }
  }
  await api("godot", { id, action: "play", focus: true });
  await api("control", { id });
}

/** Ends a playtest without telling the agent anything. */
export async function donePlaying(id: string) {
  // The game may already be closed, or there may be no display left.
  await api("godot", { id, action: "stop" }).catch(() => {});
  await api("release", { id });
}
