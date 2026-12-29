import { create } from "zustand";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { landscape } from "./art";
export type Status =
  | "working"
  | "input"
  | "approval"
  | "review"
  | "ready"
  | "paused"
  | "control"
  | "queued"
  | "error"
  | "offline"
  | "stopping";
export type Task = {
  id: string;
  root: string;
  name: string;
  path: string;
  branch: string;
  base: string;
  status: Status;
  provider: string;
  model: string;
  mode?: string;
  effort?: string;
  session?: string;
  pending: string[];
  archived?: boolean;
  merged?: boolean;
  usage?: any;
  followups?: { text: string; assets?: string[] }[];
};
export type Item = {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  asset?: string;
  /** Set on cards for files an agent created or changed. */
  file?: string;
  points?: number[];
  color?: string;
  task?: string;
};
export type Limit = { left: number; resetsAt: string | number | null };
export type Options = {
  models: { id: string; name: string; efforts: string[]; auto: boolean }[];
  usage: { fiveHour: Limit | null; weekly: Limit | null };
};
export type Board = {
  revision: number;
  items: Item[];
  selection: string[];
  removed?: Item[];
};
export type Data = {
  projects: string[];
  tasks: Task[];
  boards: Record<string, Board>;
  briefs?: Record<string, string>;
  settings: {
    limit?: number;
    godot?: string;
    notify?: boolean;
    sound?: boolean;
  };
};
export type Question = {
  prompt: string;
  description?: string;
  multiple?: boolean;
  custom?: boolean;
  options?: {
    label: string;
    description?: string;
    asset?: string;
    objectId?: string;
    recommended?: boolean;
  }[];
};
export type Msg = {
  id: string;
  time: number;
  kind: string;
  status?: string;
  operation?: string;
  text?: string;
  questions?: Question[];
  answer?: string[] | boolean;
  details?: any;
  assets?: string[];
  files?: string[];
  checkpoint?: string;
  skipped?: number;
  duration?: number;
  done?: boolean;
  failed?: boolean;
  interrupted?: boolean;
  /** For tool calls: what kind it is, and the files it changed. */
  step?: string;
  edited?: string[];
  /** A run of tool calls, folded in the conversation. */
  steps?: Msg[];
};
export const desktop = isTauri(),
  uid = () => crypto.randomUUID(),
  nameOf = (p: string) => p.split("/").pop();
export const empty: Data = {
  projects: [],
  tasks: [],
  boards: {},
  settings: {},
};
type Store = {
  data: Data;
  sample: boolean;
  chats: Record<string, Msg[]>;
  options: Record<string, Options>;
  active: string;
  root: string;
  view: string;
  toast: string;
  highlight: string;
  unread: string[];
  file: string;
  selected: string[];
  /** A canvas item to scroll to. */
  reveal: string;
  jumpTo?: { task: string; key: string };
};
export const useStudio = create<Store>(() => ({
  data: empty,
  sample: false,
  chats: {},
  options: {},
  active: "",
  root: "",
  view: "Canvas",
  toast: "",
  highlight: "",
  unread: [],
  file: "",
  selected: [],
  reveal: "",
}));
export const set = useStudio.setState,
  get = useStudio.getState;
let timer: number;
export function notice(text: unknown) {
  set({ toast: String(text) });
  clearTimeout(timer);
  timer = window.setTimeout(() => set({ toast: "" }), 4600);
}
export function prefs<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
export function save(key: string, v: unknown) {
  localStorage.setItem(key, JSON.stringify(v));
}
export const assets = new Map<string, string>();
function demo() {
  const root = "Emberfall",
    frame = (
      id: string,
      type: string,
      x: number,
      y: number,
      w: number,
      h: number,
      text: string,
      asset?: string,
      color?: string,
    ) => ({ id, type, x, y, w, h, text, asset, color });
  for (let i = 0; i < 3; i++) assets.set("scene" + i, landscape(i));
  const board = {
    revision: 0,
    selection: [],
    items: [
      frame("f", "frame", 45, 60, 665, 536, "01   /   Valley overlook"),
      frame("a", "image", 63, 80, 629, 318, "Twilight pass", "scene0"),
      frame("b", "image", 63, 416, 306, 155, "Moonlit pass", "scene1"),
      frame("c", "image", 386, 416, 306, 155, "Sunset pass", "scene2"),
      {
        ...frame(
          "h",
          "file",
          750,
          300,
          235,
          120,
          "artifacts/title-screen.html",
        ),
        file: "artifacts/title-screen.html",
        task: "sample2",
      },
      frame(
        "n",
        "note",
        750,
        110,
        235,
        165,
        "Keep the castle visible from the starting ledge.\n\nTry a little more mist. ",
        undefined,
        "#e0d0ff",
      ),
    ],
  };
  const tasks: Task[] = [
    "World art direction",
    "Character controller",
    "Forest ambience",
  ].map((name, i) => ({
    id: "sample" + i,
    name,
    root,
    path: "",
    branch: "derg/" + ["art", "movement", "audio"][i],
    base: "main",
    status: i === 0 ? "input" : i === 1 ? "approval" : "ready",
    pending: i < 2 ? ["q" + i] : [],
    provider: i === 1 ? "Codex" : "Claude Code",
    model: "",
  }));
  const msg = (kind: string, text: string, extra: Partial<Msg> = {}) => ({
    id: uid(),
    time: Date.now(),
    kind,
    text,
    ...extra,
  });
  const chats: Record<string, Msg[]> = {
    sample0: [
      msg(
        "user",
        "Explore a few lighting directions for the valley. Keep the castle as the focal point.",
      ),
      msg(
        "agent",
        "I placed three studies on the canvas. The violet sky gives the towers a clear silhouette, while the warmer version draws the eye toward the water.",
      ),
      msg("question", "", {
        id: "q0",
        status: "pending",
        questions: [
          {
            prompt: "Which lighting should I develop?",
            options: ["Violet dusk", "Moonlit teal", "Ember sunset"].map(
              (label, i) => ({
                label,
                asset: "scene" + i,
                objectId: "abc"[i],
                recommended: i === 0,
              }),
            ),
          },
          {
            prompt: "What should I add?",
            multiple: true,
            options: [
              { label: "Drifting fog" },
              { label: "Fireflies" },
              { label: "Distant birds" },
            ],
          },
        ],
      }),
    ],
    sample1: [
      msg("approval", "", {
        id: "q1",
        status: "pending",
        operation: "Run playtest",
        details: { command: "godot --path .", directory: "Emberfall" },
      }),
    ],
    sample2: [
      msg("agent", "Ready to explore sound design."),
      msg("tool", "Notion · Query data sources", { done: true, duration: 500 }),
      msg("tool", "Edit ambience.gd +12 −3", {
        done: true,
        step: "edit",
        edited: ["ambience.gd"],
        duration: 100,
      }),
      msg("tool", "Run the test suite", {
        done: true,
        failed: true,
        step: "command",
        duration: 193000,
      }),
    ],
  };
  return {
    data: { projects: [root], tasks, boards: { [root]: board }, settings: {} },
    chats,
    root,
    active: "sample0",
    sample: true,
    view: "Canvas",
    selected: [],
  };
}
export function sample() {
  set(demo());
}
export async function api<T = any>(op: string, args: any = {}): Promise<T> {
  const st = get();
  if (st.sample) {
    const data = structuredClone(st.data),
      chats = structuredClone(st.chats),
      task = data.tasks.find((t) => t.id === args.id)!;
    if (op === "send") {
      // The example has no agent; it only shows how queueing looks.
      if (!task.pending.length) throw Error("This example has no agent");
      task.followups = [...(task.followups || []), { text: args.text }];
    } else if (op === "unqueue") {
      task.followups = [];
    } else if (op === "stop") {
      for (const m of chats[args.id])
        if (m.status === "pending") m.status = "expired";
      task.status = "paused";
      task.pending = [];
    } else if (op === "answer") {
      const m = chats[args.id].find((m) => m.id === args.key)!;
      m.status = args.answer == null ? "expired" : "answered";
      m.answer = args.answer;
      task.pending = task.pending.filter((k) => k !== args.key);
      task.status = task.pending.length ? "input" : "ready";
    } else if (op === "options") {
      // Illustrative values: the example never contacts a provider.
      const efforts = ["low", "medium", "high"];
      return {
        models: [
          { id: "", name: "Default model", efforts, auto: true },
          {
            id: "quick",
            name: "Quick example model",
            efforts: [],
            auto: false,
          },
        ],
        usage: {
          fiveHour: { left: 72, resetsAt: null },
          weekly: { left: 8, resetsAt: null },
        },
      } as T;
    } else if (op === "configure") {
      Object.assign(task, {
        model: args.model,
        mode: args.mode,
        effort: args.effort,
      });
    } else if (op === "read") {
      return {
        text: `<body style="background:#17131f;color:#eee;font-family:system-ui;text-align:center">
<h1>Emberfall</h1><button onclick="this.textContent='Loading the valley…'">Start game</button></body>`,
      } as T;
    } else if (op === "skills") {
      return [
        { name: "code-review", description: "Review the current changes" },
        { name: "compact", description: "Summarise the conversation so far" },
        { name: "playtest", description: "Run the game and report problems" },
      ] as T;
    } else if (op === "brief") {
      data.briefs = { ...data.briefs, [args.root]: args.text };
    } else if (op === "board") {
      Object.assign(data.boards[st.root], {
        items: args.items,
        revision: args.revision + 1,
      });
    } else if (op === "selection") {
      data.boards[st.root].selection = args.items;
    } else if (op === "settings") {
      data.settings = args.settings;
    } else if (op === "asset" && args.data) {
      const k = uid();
      assets.set(k, "data:image/png;base64," + args.data);
      return k as T;
    } else if (op === "display")
      return (
        args.list
          ? null
          : {
              logs: "Godot Engine (example)\nERROR: Node not found: Player/Sword\n   at: player.gd:12\nReady",
            }
      ) as T;
    else if (op === "history") return chats[args.id] as T;
    else
      throw Error(
        "This example is local. Open a desktop project to run agents and Godot.",
      );
    set({ data, chats });
    return null as T;
  }
  if (!desktop)
    throw Error(
      "Launch OpenDerg with npm run tauri dev to access local projects.",
    );
  return invoke<T>("studio", { op, args });
}
const loaded = new Set<string>();
export async function select(id: string, root?: string) {
  const st = get(),
    t = st.data.tasks.find((t) => t.id === id);
  root = t?.root ?? root ?? "";
  set({
    root,
    active: id,
    selected: [],
    file: "",
    unread: st.unread.filter((k) => k !== id),
  });
  if (!st.sample) save("last", [id, root]);
  if (t && !st.sample && !loaded.has(id)) {
    const list = await api<Msg[]>("history", { id });
    loaded.add(id);
    set((x) => ({
      chats: {
        ...x.chats,
        [id]: [
          ...new Map(
            [...list, ...(x.chats[id] || [])].map((m) => [m.id, m]),
          ).values(),
        ],
      },
    }));
  }
}
export async function home() {
  loaded.clear();
  set({
    data: empty,
    sample: false,
    active: "",
    root: "",
    chats: {},
    selected: [],
    view: "Canvas",
  });
  if (desktop) set({ data: await api("state") });
}
export async function boot() {
  if (!desktop) {
    sample();
    return;
  }
  await listen<Data>("studio", ({ payload: data }) => {
    const st = get();
    if (st.sample) return;
    set({ data });
    for (const t of data.tasks)
      if (
        t.pending.some(
          (k) => !st.data.tasks.find((r) => r.id === t.id)?.pending.includes(k),
        )
      ) {
        const text =
          t.name +
          (t.status === "approval" ? " needs approval" : " needs your input");
        if (t.id !== st.active) notice(text);
        if (data.settings?.notify && !document.hasFocus())
          api("notify", { text }).catch(notice);
        if (data.settings?.sound) {
          const ctx = new AudioContext(),
            osc = ctx.createOscillator(),
            gain = ctx.createGain();
          gain.gain.value = 0.06;
          osc.connect(gain).connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.16);
          osc.onended = () => ctx.close();
        }
      }
  });
  await listen<{ task: string; message: Msg }>(
    "message",
    ({ payload: { task, message } }) => {
      if (get().sample) return;
      set((st) => {
        const list = [...(st.chats[task] || [])],
          idx = list.findLastIndex((m) => m.id === message.id);
        if (idx < 0) list.push(message);
        else list[idx] = message;
        return {
          chats: { ...st.chats, [task]: list },
          unread:
            st.active === task || st.unread.includes(task)
              ? st.unread
              : [...st.unread, task],
        };
      });
    },
  );
  await home();
  const [id, root] = prefs("last", ["", ""]);
  if (get().data.tasks.some((t) => t.id === id && !t.archived))
    await select(id, root);
}
export function compose(id: string, text: string, keys: string[] = []) {
  const name = "draft" + id;
  const previous = prefs(name, { text: "", assets: [] as string[] });
  const draft = {
    text: [previous.text, text].filter(Boolean).join("\n"),
    assets: [...new Set([...previous.assets, ...keys])],
  };
  save(name, draft);
  window.dispatchEvent(new CustomEvent("compose", { detail: { id, draft } }));
  if (id !== get().active) notice("Saved to the original task’s draft");
}
export async function upload(file: File | Blob) {
  const url = await new Promise<string>((ok, fail) => {
    let r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = fail;
    r.readAsDataURL(file);
  });
  const key = await api<string>("asset", { data: url.split(",")[1] });
  assets.set(key, url);
  return key;
}
export async function source(key: string) {
  if (!assets.has(key)) assets.set(key, await api("asset", { key }));
  return assets.get(key)!;
}
/** Place an image below everything the task already has on the board. */
export async function addToCanvas(task: Task, asset: string, text: string) {
  const board = get().data.boards[task.root];
  const own = board.items.filter((i) => i.task === task.id);
  const id = uid();
  const item: Item = {
    id,
    type: "image",
    task: task.id,
    asset,
    text,
    x: own.length ? Math.min(...own.map((i) => i.x)) : 80,
    y: own.length ? Math.max(...own.map((i) => i.y + i.h)) + 40 : 80,
    w: 480,
    h: 270,
  };
  const img = new Image();
  img.src = await source(asset);
  await img.decode().catch(() => {});
  if (img.width) item.h = (item.w * img.height) / img.width;
  await api("board", {
    id: task.id,
    revision: board.revision,
    items: [...board.items, item],
  });
  set({ selected: [id], reveal: id, view: "Canvas" });
}
export function openFile(file: string) {
  set({ file: file.replace(/^res:\/\//, ""), view: "Files" });
}
