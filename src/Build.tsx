import { useState } from "react";
import { X } from "lucide-react";
import { api, Item, notice } from "./model";

/** Asks what to build, and reports while Godot exports. */
export function NewBuild({ task, close }: { task: string; close: () => void }) {
  const [busy, wait] = useState("");
  const [error, fail] = useState("");
  async function build(target: string) {
    wait(target);
    fail("");
    try {
      await api("build", { id: task, target });
      notice("Build added to the canvas");
      close();
    } catch (e) {
      fail(String(e));
      wait("");
    }
  }
  return (
    <div className="float editing" role="dialog" aria-label="Build game">
      <p>Export this task’s game as it is now, for:</p>
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button onClick={close}>{busy ? "Hide" : "Cancel"}</button>
        {["linux", "windows"].map((target) => (
          <button
            key={target}
            className="primary"
            disabled={!!busy}
            onClick={() => build(target)}
          >
            {busy === target
              ? "Building…"
              : target === "linux"
                ? "Linux"
                : "Windows"}
          </button>
        ))}
      </div>
    </div>
  );
}

export function BuildCard({
  task,
  item,
  close,
}: {
  task: string;
  item: Item;
  close: () => void;
}) {
  const run = (action: string) =>
    api("build_action", { id: task, item: item.id, action })
      .then(() => action === "delete" && close())
      .catch(notice);
  return (
    <div className="float editing" role="dialog" aria-label="Build">
      <div className="row">
        <b className="grow">{item.text?.split("\n")[0]}</b>
        <button title="Close" onClick={close}>
          <X />
        </button>
      </div>
      <p>Playing runs the game on your desktop, outside the private display.</p>
      <div className="row end">
        <button className="danger" onClick={() => run("delete")}>
          Delete build
        </button>
        <button onClick={() => run("folder")}>Show folder</button>
        {item.text?.startsWith("Linux") && (
          <button className="primary" onClick={() => run("play")}>
            Play
          </button>
        )}
      </div>
    </div>
  );
}
