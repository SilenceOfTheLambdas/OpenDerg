import { createRoot } from "react-dom/client";
import { lazy, Suspense, useState, useEffect, useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Settings,
  Plus,
  FolderOpen,
  PanelLeft,
  ChevronDown,
  ChevronRight,
  ArrowUpRight,
  Command,
  Terminal,
  PanelRight,
  Maximize2,
  Minimize2,
  Layers,
  MonitorPlay,
  GitBranch,
  Files,
  GitCompare,
  MoreHorizontal,
  X,
  Check,
  AlertTriangle,
  Archive,
  Trash,
  Search,
  MessageCircleQuestion,
  Box,
  ArrowRight,
  FolderPlus,
  BookOpen,
  Split,
} from "lucide-react";
import logo from "../logo.svg";
import { landscape } from "./art";
import { open } from "@tauri-apps/plugin-dialog";
import {
  api,
  boot,
  compose,
  desktop,
  get,
  home,
  nameOf,
  notice,
  prefs,
  sample,
  save,
  select,
  set,
  Task,
  useStudio,
} from "./model";
import Chat, { Badge } from "./chat";
import Variations from "./Variations";
import "./style.css";
const Canvas = lazy(() => import("./Canvas")),
  Live = lazy(() => import("./Live")),
  Review = lazy(() => import("./Review"));
const Thumbnail = lazy(() =>
  import("./Live").then((m) => ({ default: m.Thumbnail })),
);
const tabs = [
  ["Canvas", Layers],
  ["Live", MonitorPlay],
  ["Changes", GitCompare],
  ["Files", Files],
] as const;
const groups = [
  ["Needs you", ["input", "approval", "error", "offline"]],
  ["In progress", ["working", "queued", "control", "stopping"]],
  ["Review", ["review"]],
  ["Ready", ["ready", "paused"]],
] as const;

function Home({ dialog }: { dialog: (s: string) => void }) {
  const [sky] = useState(() => landscape());
  const data = useStudio((x) => x.data);
  return (
    <div className="home">
      <div>
        <div
          className="hero"
          style={{
            backgroundImage:
              "linear-gradient(90deg,#151322 0%,#151322d9 32%,transparent 76%),url(" +
              sky +
              ")",
          }}
        >
          <div className="eyebrow">GODOT DEVELOPMENT STUDIO</div>
          <h1>Welcome to OpenDerg</h1>
          <p>
            Start a game, explore ideas on the canvas, and work alongside your
            coding agents.
          </p>
          <div className="row">
            <button className="primary" onClick={() => dialog("New project")}>
              <Plus />
              New project
            </button>
            <button className="solid" onClick={() => dialog("Open project")}>
              <FolderOpen />
              Open project
            </button>
          </div>
        </div>
        <div className="row sectiontitle">
          <h2>Projects</h2>
          <span className="grow" />
          <button onClick={() => dialog("Settings")}>
            <Settings /> Environment
          </button>
        </div>
        {data.projects.map((root) => (
          <div className="row" key={root}>
            <button
              className="projectrow grow"
              onClick={() =>
                select(
                  data.tasks.find((t) => t.root === root && !t.archived)?.id ||
                    "",
                  root,
                )
              }
            >
              <FolderOpen />
              <div className="grow">
                {nameOf(root)}
                <small>{root}</small>
              </div>
              <ChevronRight />
            </button>
            <button
              title="Remove from this list (files are kept)"
              onClick={() => api("forget", { root }).catch(notice)}
            >
              <X />
            </button>
          </div>
        ))}
        <button className="projectrow" onClick={sample}>
          <img src={sky} />
          <div className="grow">
            Emberfall <em>Example</em>
            <small>
              Explore the canvas and answer a sample art direction question.
            </small>
          </div>
          <ArrowUpRight />
        </button>
      </div>
    </div>
  );
}
function Modal({
  mode,
  close,
  dialog,
  task,
}: {
  mode: string;
  close: () => void;
  dialog: (s: string) => void;
  task?: Task;
}) {
  const { data, root, sample: example } = useStudio();
  const [name, rename] = useState(""),
    [dir, path] = useState(""),
    [provider, change] = useState("Claude Code"),
    [model, modelName] = useState(""),
    [template, choose] = useState("2D"),
    [init, confirm] = useState(false),
    [brief, describe] = useState(data.briefs?.[root] || "");
  const [settings, edit] = useState(data.settings || {}),
    [checks, check] = useState<Record<string, boolean>>({}),
    [busy, wait] = useState(false),
    [error, report] = useState("");
  useEffect(() => {
    if (mode === "Settings" && !example) api("check").then(check).catch(notice);
  }, [mode]);
  async function submit() {
    wait(true);
    report("");
    try {
      switch (mode) {
        case "New project":
        case "Open project": {
          if (example) await home();
          if (
            mode === "New project" &&
            (!name.trim() || name.includes("/") || /^\.+$/.test(name))
          )
            throw Error("Enter a project name");
          const project = await api<string>("project", {
            root: mode === "New project" ? dir + "/" + name.trim() : dir,
            template: mode === "New project" ? template : "",
            init,
          });
          const task = get().data.tasks.find(
            (t) => t.root === project && !t.archived,
          );
          await select(task?.id || "", project);
          if (!task) return dialog("New task");
          break;
        }
        case "New task": {
          if (!name.trim()) throw Error("Enter a task name");
          const id = await api<string>("task", {
            root,
            name: name.trim(),
            provider,
            model: model.trim(),
          });
          await select(id, root);
          set({ view: "Canvas" });
          break;
        }
        case "Settings":
          await api("settings", { settings });
          break;
        case "Design brief":
          await api("brief", { root, text: brief });
          break;
        case "Discard task":
          await api("discard", { id: task!.id, confirm: name });
          await select("", root);
          break;
        default:
          return;
      }
      close();
    } catch (e) {
      report(String(e));
    } finally {
      wait(false);
    }
  }
  const creating = mode === "New project",
    project = creating || mode === "Open project";
  const commands = [
    ...tabs.map(([v]) => ({
      label: v,
      run: () => {
        set({ view: v });
        close();
      },
    })),
    ...[
      "New task",
      "New project",
      "Open project",
      "Settings",
      "Archived tasks",
      ...(root ? ["Design brief", "Variations"] : []),
    ].map((label) => ({ label, run: () => dialog(label) })),
    ...data.tasks
      .filter((t) => !t.archived)
      .map((t) => ({
        label: nameOf(t.root) + " / " + t.name,
        run: () => {
          select(t.id);
          close();
        },
      })),
  ].filter((c) => c.label.toLowerCase().includes(name.toLowerCase()));
  return (
    <Dialog.Root open onOpenChange={(v) => !v && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content aria-describedby={undefined} className="modal">
          <div className="row">
            <Dialog.Title className="grow">{mode}</Dialog.Title>
            <Dialog.Close>
              <X />
            </Dialog.Close>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (mode === "Commands") commands[0]?.run();
              else submit();
            }}
          >
            {(creating || mode === "New task" || mode === "Discard task") && (
              <label>
                {creating
                  ? "Project name"
                  : mode === "New task"
                    ? "Task name"
                    : "Type “" +
                      task?.name +
                      "” to permanently remove this worktree and branch"}
                <input
                  autoFocus
                  required
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                  placeholder={
                    creating
                      ? "My game"
                      : mode === "New task"
                        ? "Character movement"
                        : ""
                  }
                />
              </label>
            )}
            {project && (
              <>
                <label>
                  {creating ? "Parent directory" : "Godot project folder"}
                  <div className="row">
                    <input
                      required
                      value={dir}
                      placeholder="/home/you/Games"
                      onChange={(e) => path(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const p = await open({ directory: true });
                        if (p) path(p);
                      }}
                    >
                      <FolderOpen />
                    </button>
                  </div>
                </label>
                {creating ? (
                  <label>
                    Template
                    <select
                      value={template}
                      onChange={(e) => choose(e.target.value)}
                    >
                      <option>2D</option>
                      <option>3D</option>
                      <option value="empty">Empty</option>
                    </select>
                  </label>
                ) : (
                  <label>
                    <input
                      type="checkbox"
                      checked={init}
                      onChange={(e) => confirm(e.target.checked)}
                    />{" "}
                    Initialize Git and commit non-ignored files if needed
                  </label>
                )}
                <p>
                  Open only trusted projects. Agents and Godot can execute code
                  on your computer.
                </p>
              </>
            )}
            {mode === "New task" && (
              <>
                <label>
                  Agent
                  <select
                    value={provider}
                    onChange={(e) => change(e.target.value)}
                  >
                    <option>Claude Code</option>
                    <option>Codex</option>
                  </select>
                </label>
                <label>
                  Model
                  <input
                    value={model}
                    placeholder="Provider default"
                    onChange={(e) => modelName(e.target.value)}
                  />
                </label>
                <p>
                  A new worktree starts from the current commit of{" "}
                  {nameOf(root)}. Uncommitted files stay in the original folder.
                </p>
              </>
            )}
            {mode === "Design brief" && (
              <label>
                Standing notes for every agent on this project
                <textarea
                  autoFocus
                  rows={10}
                  value={brief}
                  placeholder="Genre, art style, controls, naming rules…"
                  onChange={(e) => describe(e.target.value)}
                />
              </label>
            )}
            {mode === "Settings" && (
              <>
                <label>
                  Parallel agents
                  <input
                    type="number"
                    min="1"
                    max="12"
                    value={settings.limit ?? 2}
                    onChange={(e) =>
                      edit({ ...settings, limit: +e.target.value })
                    }
                  />
                </label>
                <label>
                  Godot executable
                  <input
                    placeholder="godot"
                    value={settings.godot || ""}
                    onChange={(e) =>
                      edit({ ...settings, godot: e.target.value })
                    }
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!settings.notify}
                    onChange={(e) =>
                      edit({ ...settings, notify: e.target.checked })
                    }
                  />{" "}
                  Desktop notifications
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={!!settings.sound}
                    onChange={(e) =>
                      edit({ ...settings, sound: e.target.checked })
                    }
                  />{" "}
                  Notification sound
                </label>
                <h3>Environment</h3>
                <div className="checks">
                  {Object.entries(checks).map(([name, ok]) => (
                    <small
                      key={name}
                      className={"row " + (ok ? "ready" : "input")}
                    >
                      {ok ? <Check /> : <AlertTriangle />}
                      {name}
                    </small>
                  ))}
                </div>
                {example && (
                  <p>Example workspace. Exit to check local dependencies.</p>
                )}
              </>
            )}
            {mode === "Commands" && (
              <>
                <input
                  autoFocus
                  placeholder="Find a command or task…"
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
                {commands.map((c, i) => (
                  <button key={i} type="button" onClick={c.run}>
                    {c.label}
                  </button>
                ))}
              </>
            )}
            {mode === "Task details" && task && (
              <>
                <label>
                  Name
                  <div className="row">
                    <input
                      defaultValue={task.name}
                      onChange={(e) => rename(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        api("rename", { id: task.id, name })
                          .then(close)
                          .catch(notice)
                      }
                      disabled={!name.trim()}
                    >
                      Rename
                    </button>
                  </div>
                </label>
                <p>{task.path}</p>
                <p>
                  {task.branch} → {task.base}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    api("archive", { id: task.id })
                      .then(() => {
                        select("", root);
                        close();
                      })
                      .catch(notice)
                  }
                >
                  <Archive />
                  Archive task
                </button>
                <button
                  type="button"
                  className="danger"
                  onClick={() => dialog("Discard task")}
                >
                  <Trash />
                  Discard task
                </button>
              </>
            )}
            {mode === "Archived tasks" && (
              <>
                {!data.tasks.some((t) => t.archived) && (
                  <p>No archived tasks.</p>
                )}
                {data.tasks
                  .filter((t) => t.archived)
                  .map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        api("archive", { id: t.id })
                          .then(() => {
                            select(t.id);
                            close();
                          })
                          .catch(notice)
                      }
                    >
                      Restore {t.name}
                    </button>
                  ))}
              </>
            )}
            {error && <p className="error">{error}</p>}
            {!["Commands", "Task details", "Archived tasks"].includes(mode) && (
              <div className="row end">
                <button type="button" onClick={close}>
                  Cancel
                </button>
                <button
                  className={mode === "Discard task" ? "danger" : "primary"}
                  disabled={busy}
                >
                  {busy
                    ? "Working…"
                    : mode === "Settings"
                      ? "Save settings"
                      : mode === "Design brief"
                        ? "Save brief"
                        : mode === "New task"
                          ? "Create task"
                          : mode === "New project"
                            ? "Create project"
                            : mode}
                </button>
              </div>
            )}
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
/** Each error or warning with the indented lines Godot prints under it. */
function problems(logs: string) {
  const blocks: string[] = [];
  let open = false;
  for (const line of logs.split("\n")) {
    if (open && /^\s+\S/.test(line)) blocks[blocks.length - 1] += "\n" + line;
    else if ((open = /error|warning/i.test(line))) blocks.push(line);
  }
  // Godot repeats per-frame errors; show each once, newest last.
  return [...new Set(blocks.reverse())].slice(0, 30).reverse();
}
function Console({ t }: { t: Task }) {
  const [tab, change] = useState("Logs"),
    [cmd, write] = useState(""),
    [logs, view] = useState(""),
    [out, show] = useState("");
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const poll = () =>
      api("display", { id: t.id })
        .then((d) =>
          view(d?.logs || "Launch the Live display to see Godot output."),
        )
        .catch(notice);
    poll();
    let i = setInterval(poll, 2000);
    return () => clearInterval(i);
  }, [t.id]);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [logs, out, tab]);
  return (
    <div className="console">
      <div className="row">
        {["Logs", "Errors", "Terminal"].map((v) => (
          <button
            className={tab === v ? "on" : ""}
            key={v}
            onClick={() => change(v)}
          >
            {v}
          </button>
        ))}
      </div>
      <pre ref={ref}>
        {tab === "Terminal"
          ? out
          : tab === "Logs"
            ? logs
            : problems(logs).map((p) => (
                <div className="problem row" key={p}>
                  <span className="grow">{p}</span>
                  <button
                    onClick={() =>
                      compose(
                        t.id,
                        "Fix this Godot error:\n```\n" + p + "\n```",
                      )
                    }
                  >
                    Fix this
                  </button>
                </div>
              ))}
      </pre>
      {tab === "Terminal" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            api("terminal", { id: t.id, command: cmd })
              .then((v) =>
                show((old) => (old + "\n$ " + cmd + "\n" + v).slice(-50000)),
              )
              .catch(notice);
            write("");
          }}
        >
          <input
            placeholder="Run a shell command in this worktree…"
            value={cmd}
            onChange={(e) => write(e.target.value)}
          />
        </form>
      )}
    </div>
  );
}
function App() {
  // Streaming tokens should only invalidate the active conversation.
  const data = useStudio((s) => s.data),
    root = useStudio((s) => s.root),
    active = useStudio((s) => s.active),
    view = useStudio((s) => s.view),
    toast = useStudio((s) => s.toast),
    example = useStudio((s) => s.sample),
    unread = useStudio((s) => s.unread);
  const [modal, dialog] = useState(""),
    [layout, resize] = useState(
      prefs("layout", {
        left: 220,
        right: 374,
        rail: true,
        dock: true,
        logs: false,
      }),
    ),
    [focus, max] = useState("");
  const task = data.tasks.find((t) => t.id === active),
    tasks = data.tasks.filter((t) => t.root === root && !t.archived),
    needs = data.tasks.filter((t) => t.pending.length);
  const [liveIds, displays] = useState<string[]>([]);
  useEffect(() => {
    if (!desktop || example || !root) return;
    const check = () => api<string[]>("running").then(displays).catch(notice);
    check();
    const timer = setInterval(check, 3500);
    return () => clearInterval(timer);
  }, [example, root]);
  const lastJump = useRef("");
  function jumpTo(task: string, key: string) {
    lastJump.current = key;
    max("");
    resize((old) => ({ ...old, dock: true }));
    set({ jumpTo: { task, key } });
    if (task !== active) select(task).catch(notice);
  }
  function next() {
    const requests = needs.flatMap((t) =>
      t.pending.map((key) => ({ task: t.id, key })),
    );
    if (!requests.length) return;
    const idx = requests.findIndex((r) => r.key === lastJump.current);
    const r = requests[(idx + 1) % requests.length];
    jumpTo(r.task, r.key);
  }
  useEffect(() => {
    function reveal(e: Event) {
      if ((e as CustomEvent).detail.id !== get().active) return;
      max("");
      resize((old) => ({ ...old, dock: true }));
    }
    window.addEventListener("compose", reveal);
    return () => window.removeEventListener("compose", reveal);
  }, []);
  useEffect(() => {
    save("layout", layout);
  }, [layout]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.key === "Escape") max("");
      if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        dialog("Commands");
      }
      if (e.ctrlKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        next();
      }
    }
    function fullscreen() {
      max((f) => (f ? "" : "workspace"));
    }
    window.addEventListener("keydown", keys);
    window.addEventListener("focusLive", fullscreen);
    // Playing from a full-width conversation has to bring the game into view.
    const show = () => max("");
    window.addEventListener("showWorkspace", show);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("focusLive", fullscreen);
      window.removeEventListener("showWorkspace", show);
    };
  });
  function splitter(side: "left" | "right") {
    return (
      <div
        className="split"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            resize({
              ...layout,
              [side]:
                side === "left"
                  ? Math.max(180, Math.min(325, e.clientX))
                  : Math.max(
                      315,
                      Math.min(innerWidth * 0.49, innerWidth - e.clientX),
                    ),
            });
        }}
      />
    );
  }
  function leave() {
    max("");
    save("last", ["", ""]);
    home().catch(notice);
  }
  const rail = layout.rail && !focus,
    dock = layout.dock && focus !== "workspace";
  return (
    <>
      <header className="row">
        <button className="brand" onClick={leave}>
          <img src={logo} />
          OpenDerg
        </button>
        {root && (
          <>
            <i />
            <button
              title="Toggle task rail"
              onClick={() => resize({ ...layout, rail: !layout.rail })}
            >
              <PanelLeft />
            </button>
            <button onClick={() => dialog("Commands")}>
              <Box />
              {nameOf(root)}
              <ChevronDown />
            </button>
          </>
        )}
        {example && (
          <button className="example" onClick={leave}>
            Example · Exit
          </button>
        )}
        <span className="grow" />
        {root && (
          <button
            className="primary"
            disabled={example}
            onClick={() => {
              max("");
              resize({ ...layout, dock: true });
              dialog("New task");
            }}
          >
            <Plus />
            New task
          </button>
        )}
        <button title="Commands · Ctrl K" onClick={() => dialog("Commands")}>
          <Command />
          <kbd>K</kbd>
        </button>
        <button title="Settings" onClick={() => dialog("Settings")}>
          <Settings />
        </button>
        {task && (
          <button
            title="Toggle chat"
            onClick={() => {
              max("");
              resize({ ...layout, dock: !layout.dock });
            }}
          >
            <PanelRight />
          </button>
        )}
      </header>
      {!root ? (
        <Home dialog={dialog} />
      ) : (
        <main>
          {rail && (
            <>
              <aside className="rail" style={{ width: layout.left }}>
                <div className="row railtitle">
                  <h3>Tasks</h3>
                  <span className="grow" />
                  <button
                    title="Design brief"
                    onClick={() => dialog("Design brief")}
                  >
                    <BookOpen />
                  </button>
                  <button
                    title="Variations"
                    onClick={() => dialog("Variations")}
                  >
                    <Split />
                  </button>
                  <button
                    title="Archived tasks"
                    onClick={() => dialog("Archived tasks")}
                  >
                    <Archive />
                  </button>
                </div>
                {groups.map(([group, states]) => {
                  const rows = tasks.filter((t) =>
                    (states as readonly string[]).includes(t.status),
                  );
                  return rows.length ? (
                    <section key={group}>
                      <div className="eyebrow row">
                        {group}
                        <span>{rows.length}</span>
                      </div>
                      {rows.map((t) => (
                        <div
                          className={
                            "task " + (t.id === active ? "current" : "")
                          }
                          key={t.id}
                        >
                          <button
                            onClick={() => {
                              if (t.pending.length) jumpTo(t.id, t.pending[0]);
                              else {
                                select(t.id);
                                resize({ ...layout, dock: true });
                              }
                            }}
                          >
                            <b>
                              {t.name}
                              {unread.includes(t.id) && " •"}
                            </b>
                            <Badge state={t.status} />
                            {liveIds.includes(t.id) &&
                              (active !== t.id || view !== "Live") && (
                                <Suspense fallback={null}>
                                  <Thumbnail id={t.id} />
                                </Suspense>
                              )}
                          </button>
                          {active === t.id && (
                            <button
                              title="Task details"
                              onClick={() => dialog("Task details")}
                            >
                              <MoreHorizontal />
                            </button>
                          )}
                        </div>
                      ))}
                    </section>
                  ) : null;
                })}
                <div className="grow" />
                <button onClick={leave}>
                  <FolderOpen />
                  All projects
                </button>
              </aside>
              {splitter("left")}
            </>
          )}
          {!task ? (
            <div className="empty grow">
              <Box size={40} />
              <h2>{nameOf(root)}</h2>
              <button className="primary" onClick={() => dialog("New task")}>
                <Plus />
                Create a task
              </button>
            </div>
          ) : (
            <>
              {focus !== "chat" && (
                <div className="workspace">
                  <nav className="row">
                    {tabs.map(([v, I]) => (
                      <button
                        key={v}
                        className={view === v ? "tab" : ""}
                        onClick={() => set({ view: v })}
                      >
                        <I />
                        {v}
                      </button>
                    ))}
                    <span className="grow" />
                    <button
                      title="Focus workspace"
                      onClick={() => max(focus ? "" : "workspace")}
                    >
                      {focus ? <Minimize2 /> : <Maximize2 />}
                    </button>
                  </nav>
                  <Suspense
                    fallback={<div className="empty">Opening {view}…</div>}
                  >
                    {view === "Canvas" ? (
                      <Canvas key={active} task={task} />
                    ) : view === "Live" ? (
                      <Live key={active} task={task} />
                    ) : (
                      <Review key={active + view} task={task} />
                    )}
                  </Suspense>
                  {layout.logs && <Console key={active} t={task} />}
                </div>
              )}
              {dock && (
                <>
                  {!focus && splitter("right")}
                  <div
                    className={"dock " + focus}
                    style={{ width: focus ? "100%" : layout.right }}
                  >
                    <button
                      className="focusChat"
                      title="Focus conversation"
                      onClick={() => max(focus ? "" : "chat")}
                    >
                      {focus ? <Minimize2 /> : <Maximize2 />}
                    </button>
                    <Chat key={active} task={task} />
                  </div>
                </>
              )}
            </>
          )}
        </main>
      )}
      <footer className="row">
        {task && (
          <>
            <GitBranch />
            {task.branch}
            <i />
            <button onClick={() => resize({ ...layout, logs: !layout.logs })}>
              <Terminal />
              Console
            </button>
          </>
        )}
        <span className="grow" />
        {task && <Badge state={task.status} />}
        <i />
        {data.tasks.filter((t) => t.status === "working").length} working
        <button
          disabled={!needs.length}
          className={needs.length ? "input" : ""}
          title="Next request · Ctrl J"
          onClick={next}
        >
          <MessageCircleQuestion />
          {needs.length
            ? needs.reduce((n, t) => n + t.pending.length, 0) + " awaiting you"
            : "No requests"}
        </button>
      </footer>
      {modal === "Variations" && <Variations close={() => dialog("")} />}
      {modal && modal !== "Variations" && (
        <Modal
          key={modal}
          mode={modal}
          dialog={dialog}
          close={() => dialog("")}
          task={task}
        />
      )}
      {toast && (
        <div role="status" className="toast">
          {toast}
        </div>
      )}
    </>
  );
}
boot()
  .catch(notice)
  .finally(() => createRoot(document.getElementById("root")!).render(<App />));
