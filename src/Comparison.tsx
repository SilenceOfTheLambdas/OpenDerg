import { useEffect, useState } from "react";
import { api } from "./model";

export type Entry = { path: string; status: string };
type Pair = { before: string | null; after: string | null };

// Match nodes by their scene-relative path. Retain raw property expressions
// rather than interpreting Godot resources inside the webview.
function nodes(source: string | null) {
  const result = new Map<string, Map<string, string>>();
  let current: Map<string, string> | undefined;
  for (const line of (source || "").split(/\r?\n/)) {
    if (line.startsWith("[")) {
      current = undefined;
      const name = line.match(/^\[node name="([^"]+)"/)?.[1];
      if (name) {
        const parent = line.match(/ parent="([^"]+)"/)?.[1];
        current = new Map();
        current.set(
          "type",
          line.match(/ type="([^"]+)"/)?.[1] ||
            line.match(/ instance=(.+?)\]$/)?.[1] ||
            "Inherited",
        );
        result.set(
          parent === undefined
            ? name
            : parent === "."
              ? "./" + name
              : "./" + parent + "/" + name,
          current,
        );
      }
    } else if (current) {
      const ix = line.indexOf(" = ");
      if (ix > 0) current.set(line.slice(0, ix), line.slice(ix + 3));
    }
  }
  return result;
}
export function SceneComparison({ pair }: { pair: Pair }) {
  const before = nodes(pair.before),
    after = nodes(pair.after);
  const changes = [...new Set([...before.keys(), ...after.keys()])].flatMap(
    (path) => {
      const a = before.get(path),
        b = after.get(path);
      const fields = [
        ...new Set([...(a?.keys() || []), ...(b?.keys() || [])]),
      ].filter((k) => a?.get(k) !== b?.get(k));
      if (!fields.length) return [];
      return [
        <details key={path} open>
          <summary>
            <b className={!a ? "ready" : !b ? "error" : ""}>
              {!a ? "Added" : !b ? "Removed" : "Edited"}
            </b>
            {path}
          </summary>
          {fields.map((k) => (
            <div key={k} className="propertyDiff">
              <span>{k}</span>
              <del>{a?.get(k) ?? "—"}</del>
              <ins>{b?.get(k) ?? "—"}</ins>
            </div>
          ))}
        </details>,
      ];
    },
  );
  return (
    <div className="sceneDiff">
      {changes.length ? (
        changes
      ) : (
        <small>
          No simple node changes detected. Check the full diff below.
        </small>
      )}
    </div>
  );
}
export default function Comparison({
  id,
  tree,
  file,
}: {
  id: string;
  tree: string;
  file: string;
}) {
  const [pair, setPair] = useState<Pair>(),
    [error, fail] = useState("");
  useEffect(() => {
    let alive = true;
    api<Pair>("review", { id, tree, file })
      .then((p) => alive && setPair(p))
      .catch((e) => alive && fail(String(e)));
    return () => {
      alive = false;
    };
  }, [id, tree, file]);
  if (!pair) return <div className="bar">{error || "Reading snapshot…"}</div>;
  if (file.endsWith(".tscn")) return <SceneComparison pair={pair} />;
  return (
    <div className="imagePair">
      {(["before", "after"] as const).map((k) => (
        <figure key={k}>
          <figcaption>{k === "before" ? "Base" : "Proposed"}</figcaption>
          {pair[k] ? (
            <img src={pair[k]} alt={k + " " + file} />
          ) : (
            <small>{k === "before" ? "New asset" : "Deleted"}</small>
          )}
        </figure>
      ))}
    </div>
  );
}
