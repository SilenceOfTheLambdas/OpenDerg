import { useEffect, useState } from "react";
import {
  Box,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  X,
  ListTree,
  TriangleAlert,
  MessageSquarePlus,
} from "lucide-react";
import { api, compose, openFile } from "./model";

type NodeRow = { name: string; path: string; type: string };
type Scene = Omit<NodeRow, "path"> & { children: Scene[] };
type Diagnostic = {
  file: string;
  line: number;
  function: string;
  text: string;
  type: number;
};
type Snapshot = {
  nodes: NodeRow[];
  properties: Record<string, string>;
  errors: Diagnostic[];
  fps?: number;
  truncated?: boolean;
};
function flatten(root: Scene) {
  const rows: NodeRow[] = [];
  function visit(node: Scene, path: string) {
    rows.push({ name: node.name, type: node.type, path });
    for (const child of node.children)
      visit(child, path === "." ? child.name : path + "/" + child.name);
  }
  visit(root, ".");
  return rows;
}
const empty: Snapshot = { nodes: [], properties: {}, errors: [] };
export function Inspector({ id, close }: { id: string; close: () => void }) {
  const [live, mode] = useState(false),
    [path, select] = useState("."),
    [filter, search] = useState(""),
    [seq, refresh] = useState(0);
  const [snapshot, show] = useState<Snapshot>(empty),
    [error, report] = useState(""),
    [collapsed, toggle] = useState<string[]>([]);
  const [follow, auto] = useState(true);
  useEffect(() => {
    let ended = false,
      timer: number;
    const call = <T,>(action: string) => api<T>("godot", { id, action, path });
    async function tick() {
      try {
        let data: Snapshot;
        if (live) data = await call<Snapshot>("inspect_runtime");
        else {
          const nodes = flatten(await call<Scene>("get_scene_tree"));
          data = {
            nodes,
            properties: nodes.some((n) => n.path === path)
              ? await call("inspect_node")
              : {},
            errors: [],
          };
        }
        if (ended) return;
        if (!data.nodes.some((n) => n.path === path)) select(".");
        show(data);
        report("");
      } catch (e) {
        if (!ended) report(String(e));
        // The panel is open before the editor is ready to answer.
        if (!ended && !live) timer = window.setTimeout(tick, 2000);
      }
      if (live && follow && !ended) timer = window.setTimeout(tick, 1200);
    }
    tick();
    return () => {
      ended = true;
      clearTimeout(timer);
    };
  }, [id, live, path, follow, seq]);
  const node = snapshot.nodes.find((n) => n.path === path);
  const entries = Object.entries(snapshot.properties).filter(([k, v]) =>
    (k + " " + v).toLowerCase().includes(filter.toLowerCase()),
  );
  function send(text: string) {
    compose(id, text);
  }
  return (
    <aside className="inspector" aria-label="Scene inspector">
      <div className="row">
        <ListTree size={16} />
        <b className="grow">Inspector</b>
        <button title="Refresh inspector" onClick={() => refresh(seq + 1)}>
          <RefreshCw />
        </button>
        <button title="Close inspector" onClick={close}>
          <X />
        </button>
      </div>
      <div className="row">
        {["Editor", "Running game"].map((label, i) => (
          <button
            className={live === !!i ? "on" : ""}
            key={label}
            onClick={() => {
              if (live !== !!i) {
                mode(!!i);
                select(".");
                show(empty);
                report("");
                toggle([]);
                search("");
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {live && (
        <div className="row">
          <label className="grow">
            <input
              type="checkbox"
              checked={follow}
              onChange={(e) => auto(e.target.checked)}
            />
            Auto-refresh
          </label>
          {!error && snapshot.fps !== undefined && (
            <small>{snapshot.fps} FPS</small>
          )}
        </div>
      )}
      {error ? (
        <p role="status">{error}</p>
      ) : (
        <>
          <div className="nodeList">
            {snapshot.nodes.map((n, i) => {
              const closed = collapsed.includes(n.path);
              if (
                n.path !== "." &&
                collapsed.some((k) => k === "." || n.path.startsWith(k + "/"))
              )
                return null;
              const children =
                n.path === "."
                  ? snapshot.nodes.length > 1
                  : snapshot.nodes[i + 1]?.path.startsWith(n.path + "/");
              return (
                <div
                  className={
                    "nodeRow row " + (path === n.path ? "selected" : "")
                  }
                  key={n.path}
                  style={{
                    paddingLeft: Math.min(
                      84,
                      n.path === "." ? 0 : n.path.split("/").length * 12,
                    ),
                  }}
                >
                  {children ? (
                    <button
                      aria-label={"Toggle " + n.name}
                      aria-expanded={!closed}
                      onClick={() =>
                        toggle(
                          closed
                            ? collapsed.filter((k) => k !== n.path)
                            : [...collapsed, n.path],
                        )
                      }
                    >
                      {closed ? <ChevronRight /> : <ChevronDown />}
                    </button>
                  ) : (
                    <Box size={13} />
                  )}
                  <button
                    title={n.path}
                    onClick={() => {
                      select(n.path);
                      search("");
                    }}
                  >
                    {n.name}
                    <small>{n.type}</small>
                  </button>
                </div>
              );
            })}
          </div>
          {snapshot.truncated && <small>Showing up to 1,000 nodes</small>}
          {snapshot.errors.length > 0 && (
            <details className="diagnostics">
              <summary>
                <TriangleAlert size={14} />
                {snapshot.errors.length} runtime diagnostics
              </summary>
              {snapshot.errors
                .slice()
                .reverse()
                .map((d, i) => (
                  <div key={i}>
                    {d.text}
                    <div className="row">
                      <button
                        title={d.file}
                        disabled={!d.file.startsWith("res://")}
                        onClick={() => openFile(d.file)}
                      >
                        {d.file.split("/").at(-1)} · {d.line}
                      </button>
                      <button
                        title="Discuss diagnostic"
                        onClick={() =>
                          send(d.file + ":" + d.line + " — " + d.text)
                        }
                      >
                        <MessageSquarePlus />
                      </button>
                    </div>
                  </div>
                ))}
            </details>
          )}
          {node && (
            <>
              <div className="row">
                <b className="grow">{node.name}</b>
                <button
                  title="Attach node to chat"
                  onClick={() =>
                    send(
                      [
                        live ? "Runtime" : "Editor",
                        node.path,
                        node.type,
                        ...entries.slice(0, 40).map(([k, v]) => k + " = " + v),
                      ].join("\n"),
                    )
                  }
                >
                  <MessageSquarePlus />
                </button>
              </div>
              <input
                aria-label="Filter properties"
                placeholder="Filter properties…"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
              <dl>
                {entries.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v || "—"}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </>
      )}
    </aside>
  );
}
