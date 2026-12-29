import { useState, useEffect } from "react";
import Comparison, { type Entry } from "./Comparison";
import { api, Task, notice, useStudio, openFile, set, compose } from "./model";
import CodeMirror from "@uiw/react-codemirror";
import { StreamLanguage } from "@codemirror/language";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { python } from "@codemirror/legacy-modes/mode/python";
import { Asset } from "./chat";
import { GitMerge, RefreshCw, FileCode, Folder } from "lucide-react";
const langs = [StreamLanguage.define(diff), StreamLanguage.define(python)];
export default function Review({ task: t }: { task: Task }) {
  const view = useStudio((x) => x.view),
    file = useStudio((x) => x.file),
    sample = useStudio((x) => x.sample),
    changes = view === "Changes";
  const [data, show] = useState<any>(),
    [confirm, ask] = useState(false),
    [content, read] = useState<any>(),
    [filter, search] = useState("");
  const id = t.id;
  const [selected, pick] = useState("");
  const [revision, bump] = useState(0);
  const [merging, lock] = useState(false);
  const [loading, wait] = useState(true);
  const [err, fail] = useState("");
  const [request, track] = useState(0);
  function refresh() {
    track((n) => n + 1);
  }
  useEffect(() => {
    if (sample) return;
    let current = true;
    ask(false);
    pick("");
    wait(true);
    fail("");
    show(undefined);
    api(changes ? "review" : "files", { id })
      .then((v) => {
        if (current) {
          show(v);
          bump((n) => n + 1);
        }
      })
      .catch((e) => current && fail(String(e)))
      .finally(() => current && wait(false));
    return () => {
      current = false;
    };
  }, [id, request, changes, sample]);
  useEffect(() => {
    let mounted = true;
    read(null);
    if (file && !changes && !sample)
      api("read", { id, file })
        .then((x) => mounted && read(x))
        .catch(notice);
    return () => {
      mounted = false;
    };
  }, [file, id, changes, revision]);
  if (sample)
    return (
      <div className="empty">
        <Folder size={32} />
        <h3>Example project</h3>
        <p>Open a desktop project to browse its files and changes.</p>
      </div>
    );
  return (
    <div className="review">
      <div className="bar row">
        <b>{changes ? "Review against " + t.base : "Project files"}</b>
        <span className="grow" />
        {!changes && file && content && (
          <button
            title="Attach file reference"
            onClick={() =>
              compose(
                id,
                "Project file: res://" + file,
                content.asset ? [content.asset] : [],
              )
            }
          >
            Attach to chat
          </button>
        )}
        <button title="Refresh" disabled={loading || merging} onClick={refresh}>
          <RefreshCw />
        </button>
        {changes && data?.diff && !t.merged && !confirm && (
          <button className="primary" onClick={() => ask(true)}>
            <GitMerge />
            Merge
          </button>
        )}
      </div>
      {err && <p className="error bar">{err}</p>}
      {loading && <small className="bar">Reading worktree…</small>}
      {confirm && (
        <section className="prompt">
          <h3>Merge these changes into {t.base}?</h3>
          <p>
            This commits the reviewed snapshot and closes the task. Save and
            close Live first.
          </p>
          <div className="row end">
            <button onClick={() => ask(false)}>Cancel</button>
            <button
              className="primary"
              disabled={merging}
              onClick={() => {
                lock(true);
                api("merge", { id, tree: data.tree })
                  .then(() => {
                    ask(false);
                    notice("Changes merged");
                  })
                  .catch(notice)
                  .finally(() => lock(false));
              }}
            >
              Confirm merge
            </button>
          </div>
        </section>
      )}
      {changes ? (
        <>
          <div className="paths">
            {data?.entries.map((entry: Entry) => (
              <button
                className={selected === entry.path ? "on" : ""}
                key={entry.path}
                onClick={() => {
                  if (/\.(png|jpe?g|gif|webp|tscn)$/i.test(entry.path))
                    pick(selected === entry.path ? "" : entry.path);
                  else if (entry.status !== "D") openFile(entry.path);
                  else notice("Deleted file. See the diff below.");
                }}
              >
                <small
                  className={
                    entry.status === "D"
                      ? "error"
                      : entry.status === "A"
                        ? "ready"
                        : ""
                  }
                >
                  {entry.status}
                </small>
                {entry.path}
              </button>
            ))}
          </div>
          {selected && data && (
            <Comparison
              key={selected + data.tree}
              id={id}
              tree={data.tree}
              file={selected}
            />
          )}
          {data && !data.diff ? (
            <div className="empty">No changes in this worktree</div>
          ) : (
            <CodeMirror
              value={data?.diff || ""}
              editable={false}
              theme="dark"
              extensions={[langs[0]]}
            />
          )}
        </>
      ) : (
        <div className="filegrid">
          <aside>
            <input
              placeholder="Filter files…"
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
            {data
              ?.filter((p: string) =>
                p.toLowerCase().includes(filter.toLowerCase()),
              )
              .map((p: string) => (
                <button
                  key={p}
                  title={p}
                  className={file === p ? "on" : ""}
                  onClick={() => openFile(p)}
                >
                  <FileCode />
                  {p}
                </button>
              ))}
          </aside>
          <div>
            {content?.asset ? (
              <Asset asset={content.asset} />
            ) : content ? (
              <CodeMirror
                value={content.text}
                theme="dark"
                editable={false}
                extensions={[langs[1]]}
              />
            ) : (
              <div className="empty">Select a project file</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
