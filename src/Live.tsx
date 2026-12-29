import { useEffect, useState, useRef } from "react";
import {
  Camera,
  Bug,
  Check,
  ImagePlus,
  MousePointer2,
  Play,
  Square,
  Monitor,
  Maximize,
  Power,
  ListTree,
  MonitorPlay,
  RefreshCw,
} from "lucide-react";
import { Inspector } from "./Inspector";
import RFB from "@novnc/novnc";
import {
  addToCanvas,
  api,
  compose,
  Task,
  notice,
  prefs,
  save,
  set,
  get,
} from "./model";
import { displayDefaults, donePlaying } from "./play";
import { getCurrentWindow } from "@tauri-apps/api/window";
export default function Live({ task: t }: { task: Task }) {
  const id = t.id,
    node = useRef<HTMLDivElement>(null),
    rfb = useRef<RFB>(null);
  const [display, show] = useState<any>(),
    [options, edit] = useState(prefs("live", displayDefaults)),
    [launching, wait] = useState(false),
    [connected, connect] = useState(false),
    // Open until closed, and then remembered.
    [tree, setTree] = useState(() => prefs("inspector", true)),
    [attempt, retry] = useState(0),
    [confirm, ask] = useState(false),
    [interrupting, warn] = useState(false);
  const control = t.status === "control";
  function action(action: string, extra = {}) {
    return api("godot", { id, action, ...extra });
  }
  function inspect(open: boolean) {
    setTree(open);
    save("inspector", open);
  }
  function refresh() {
    api("display", { id, list: true }).then(show).catch(notice);
  }
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 4500);
    window.addEventListener("displayChanged", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("displayChanged", refresh);
    };
  }, [id]);
  useEffect(() => {
    if (!display?.url || !node.current) return;
    const client = new RFB(node.current, display.url);
    rfb.current = client;
    client.scaleViewport = true;
    client.viewOnly = true;
    let alive = true,
      timer: number;
    client.addEventListener("connect", () => {
      if (alive) connect(true);
    });
    client.addEventListener("disconnect", () => {
      if (!alive) return;
      connect(false);
      timer = window.setTimeout(() => retry((n) => n + 1), 2000);
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      client.disconnect();
      connect(false);
    };
  }, [display?.url, attempt]);
  useEffect(() => {
    if (rfb.current) rfb.current.viewOnly = !control;
  }, [control, connected]);
  // Gathers what the agent needs to act on something noticed while playing.
  async function report() {
    try {
      const shot = await action("screenshot");
      // Runtime data exists only while a game is running.
      const game: any = await action("inspect_runtime", { path: "." }).catch(
        () => null,
      );
      const errors = (game?.errors || [])
        .slice(-5)
        .map((e: any) => `${e.file}:${e.line} — ${e.text}`);
      compose(
        id,
        [
          "Playtest report (screenshot attached).",
          "What happened: ",
          game?.fps !== undefined ? `Game FPS: ${game.fps}` : "",
          errors.length ? "Recent errors:\n" + errors.join("\n") : "",
        ]
          .filter(Boolean)
          .join("\n"),
        [shot],
      );
    } catch (e) {
      notice(e);
    }
  }
  useEffect(() => {
    // Captured first, so it works while the game has the keyboard.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "F8" || !display) return;
      e.preventDefault();
      e.stopPropagation();
      report();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [id, display?.url]);
  async function launch() {
    wait(true);
    save("live", options);
    try {
      show(await api("launch", { id, ...options }));
    } catch (e) {
      notice(e);
    } finally {
      wait(false);
    }
  }
  // window.confirm does not block inside the app, so this asks in the page.
  async function takeover(confirmed = false) {
    if (t.pending.length && !confirmed) {
      warn(true);
      return;
    }
    warn(false);
    await api("control", { id });
  }
  // Only on request: finishing a playtest says nothing to the agent.
  async function continueAgent() {
    const shot = await action("screenshot");
    await api("release", { id });
    await api("resume", {
      id,
      text: "I have finished controlling Godot. Inspect the updated state and continue the task.",
      assets: [shot],
    });
  }
  if (!display)
    return (
      <div className="empty liveStart">
        <MonitorPlay size={40} />
        <h2>Private Godot display</h2>
        <p>
          Run the editor and game in this task’s worktree. Only open projects
          you trust.
        </p>
        <div className="row">
          <select
            value={options.size}
            onChange={(e) => edit({ ...options, size: e.target.value })}
          >
            {["1280x720", "1600x900", "1920x1080"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select
            value={options.fps}
            onChange={(e) => edit({ ...options, fps: +e.target.value })}
          >
            <option value="30">30 FPS</option>
            <option value="60">60 FPS</option>
          </select>
        </div>
        <label>
          <input
            type="checkbox"
            checked={options.software}
            onChange={(e) => edit({ ...options, software: e.target.checked })}
          />{" "}
          Software rendering
        </label>
        <button
          className="primary"
          disabled={launching || t.merged || get().sample}
          onClick={launch}
        >
          <Play />
          {launching ? "Launching…" : "Launch Godot"}
        </button>
      </div>
    );
  return (
    <div className="live">
      <div className="row bar">
        <Monitor />
        <small>
          {display.dead
            ? "Editor exited"
            : connected
              ? display.software
                ? "Connected · Software"
                : "Connected"
              : "Connecting…"}
        </small>
        <select
          value=""
          onChange={(e) =>
            api("display", { id, window: +e.target.value }).catch(notice)
          }
        >
          <option value="">Switch window</option>
          {display.windows.map((w: any) => (
            <option key={w.id} value={w.id}>
              {w.title}
            </option>
          ))}
        </select>
        <span className="grow" />
        <button
          title="Scene tree"
          className={tree ? "on" : ""}
          onClick={() => inspect(!tree)}
        >
          <ListTree />
        </button>
        <button
          title="Fullscreen"
          onClick={async () => {
            const win = getCurrentWindow();
            await win.setFullscreen(!(await win.isFullscreen()));
            window.dispatchEvent(new Event("focusLive"));
          }}
        >
          <Maximize />
        </button>
        <button title="Close display" onClick={() => ask(true)}>
          <Power />
        </button>
      </div>
      <div className="livebody">
        <div ref={node} className="rfb" />
        {tree && <Inspector id={id} close={() => inspect(false)} />}
      </div>
      {confirm && (
        <div className="float editing">
          <p>Close the editor and game? Unsaved work will be lost.</p>
          <div className="row end">
            <button onClick={() => ask(false)}>Cancel</button>
            <button
              className="danger"
              onClick={async () => {
                try {
                  await api("shutdown", { id });
                } catch (e) {
                  notice(e);
                  return;
                }
                if (control) await api("release", { id });
                show(null);
                ask(false);
              }}
            >
              Close display
            </button>
          </div>
        </div>
      )}
      {interrupting && (
        <div className="float editing">
          <p>
            Taking control interrupts the agent and cancels its pending
            requests.
          </p>
          <div className="row end">
            <button onClick={() => warn(false)}>Cancel</button>
            <button
              className="primary"
              onClick={() => takeover(true).catch(notice)}
            >
              Take control
            </button>
          </div>
        </div>
      )}
      <div className="row bar">
        <button
          title="Play main scene"
          onClick={() => action("play").catch(notice)}
        >
          <Play />
          Play
        </button>
        <button
          title="Play current scene"
          onClick={() => action("play", { current: true }).catch(notice)}
        >
          <MonitorPlay />
        </button>
        <button title="Stop game" onClick={() => action("stop").catch(notice)}>
          <Square />
        </button>
        <button
          title="Attach screenshot to chat"
          onClick={() =>
            action("screenshot")
              .then((key) => compose(id, "", [key]))
              .catch(notice)
          }
        >
          <Camera />
        </button>
        <button
          title="Add screenshot to canvas"
          onClick={() =>
            action("screenshot")
              .then((key) => addToCanvas(t, key, "Playtest screenshot"))
              .catch(notice)
          }
        >
          <ImagePlus />
        </button>
        <button title="Report a problem · F8" onClick={report}>
          <Bug />
          Report
        </button>
        <span className="grow" />
        {control ? (
          <>
            {t.session && (
              <button onClick={() => continueAgent().catch(notice)}>
                Done, continue agent
              </button>
            )}
            <button
              className="primary"
              onClick={() => donePlaying(id).catch(notice)}
            >
              <Check />
              Done playing
            </button>
          </>
        ) : (
          <button className="primary" onClick={() => takeover().catch(notice)}>
            <MousePointer2 />
            Take control
          </button>
        )}
      </div>
    </div>
  );
}
export function Thumbnail({ id }: { id: string }) {
  const [src, change] = useState("");
  useEffect(() => {
    let stop = false;
    async function tick() {
      if (stop) return;
      try {
        const d = await api("display", { id });
        if (!d || d.dead) {
          change("");
          return;
        }
        const v = await api("godot", {
          id,
          action: "screenshot",
          thumbnail: true,
        });
        if (!stop) change("data:image/png;base64," + v.image);
      } catch {
        change("");
      } finally {
        if (!stop) setTimeout(tick, 1000);
      }
    }
    tick();
    return () => {
      stop = true;
    };
  }, [id]);
  return src ? <img src={src} alt="Running display" /> : null;
}
