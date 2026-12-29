import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { api, select, set, useStudio } from "./model";

/** One prompt, several tasks; their canvas frames sit side by side. */
export default function Variations({ close }: { close: () => void }) {
  const root = useStudio((s) => s.root);
  const [name, rename] = useState(""),
    [prompt, write] = useState(""),
    [count, choose] = useState({ "Claude Code": 1, Codex: 1 }),
    [mode, change] = useState("manual"),
    [busy, wait] = useState(false),
    [error, report] = useState("");
  const total = count["Claude Code"] + count.Codex;
  async function create() {
    wait(true);
    report("");
    try {
      let first = "";
      for (const [provider, n] of Object.entries(count))
        for (let i = 1; i <= n; i++) {
          const id = await api<string>("task", {
            root,
            name: `${name.trim()} · ${provider.split(" ")[0]} ${i}`,
            provider,
            model: "",
          });
          await api("configure", { id, mode, model: "", effort: "" });
          await api("send", {
            id,
            text:
              prompt +
              (total > 1
                ? `\n\n(This is one of ${total} independent variations of the same request. Make your own choices; do not aim for the obvious one.)`
                : ""),
          });
          first ||= id;
        }
      await select(first, root);
      set({ view: "Canvas" });
      close();
    } catch (e) {
      // Tasks already created keep running and appear in the list.
      report(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog.Root open onOpenChange={(v) => !v && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="shade" />
        <Dialog.Content aria-describedby={undefined} className="modal">
          <div className="row">
            <Dialog.Title className="grow">Variations</Dialog.Title>
            <Dialog.Close title="Close">
              <X />
            </Dialog.Close>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <label>
              Name
              <input
                autoFocus
                required
                placeholder="Title screen"
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
            <label>
              Request
              <textarea
                required
                rows={4}
                value={prompt}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            {(["Claude Code", "Codex"] as const).map((provider) => (
              <label key={provider}>
                {provider} attempts
                <input
                  type="number"
                  min={0}
                  max={3}
                  value={count[provider]}
                  onChange={(e) =>
                    choose({
                      ...count,
                      [provider]: Math.max(0, Math.min(3, +e.target.value)),
                    })
                  }
                />
              </label>
            ))}
            <label>
              Mode
              <select value={mode} onChange={(e) => change(e.target.value)}>
                <option value="manual">Manual</option>
                <option value="auto">Auto</option>
              </select>
            </label>
            <p>Each attempt is a separate task and uses your plan limits.</p>
            {error && <p className="error">{error}</p>}
            <div className="row end">
              <button type="button" onClick={close}>
                Cancel
              </button>
              <button className="primary" disabled={busy || !total}>
                {busy
                  ? "Starting…"
                  : `Start ${total} ${total === 1 ? "task" : "tasks"}`}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
