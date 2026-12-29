import { useEffect, useState } from "react";
import { api, Task, notice, useStudio, set, Options, Limit } from "./model";

const modes = [
  ["manual", "Manual", "Asks before changing files"],
  ["plan", "Plan", "Reads and proposes, without changing files"],
  ["auto", "Auto", "Edits on its own; a reviewer checks risky actions"],
] as const;
const busyStates = ["queued", "working", "input", "approval", "stopping"];

async function load(provider: string) {
  try {
    const next = await api<Options>("options", { provider });
    set((s) => ({ options: { ...s.options, [provider]: next } }));
  } catch (e) {
    notice(e);
  }
}

function resets(at: Limit["resetsAt"]) {
  if (!at) return "";
  return (
    "Resets " +
    new Date(at).toLocaleString([], {
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    })
  );
}

function Usage({ label, limit }: { label: string; limit: Limit | null }) {
  if (!limit) return null;
  return (
    <span
      className={"limit " + (limit.left <= 10 ? "low" : "")}
      title={resets(limit.resetsAt)}
    >
      {label}
      <meter min={0} max={100} value={limit.left} />
      {limit.left}% left
    </span>
  );
}

export default function Controls({ task: t }: { task: Task }) {
  const options = useStudio((s) => s.options[t.provider]);
  const busy = busyStates.includes(t.status);
  const [saving, save] = useState(false);
  // Read on open and after each turn, then every five minutes.
  useEffect(() => {
    if (busy && options) return;
    load(t.provider);
    const timer = setInterval(() => load(t.provider), 300_000);
    return () => clearInterval(timer);
  }, [t.provider, busy]);

  const models = options?.models || [];
  const model = models.find((m) => m.id === t.model);
  const mode = t.mode || "manual";
  async function configure(change: Partial<Task>) {
    const next = { model: t.model, mode, effort: t.effort || "", ...change };
    // Effort levels differ between models.
    const efforts = models.find((m) => m.id === next.model)?.efforts;
    if (efforts && !efforts.includes(next.effort)) next.effort = "";
    save(true);
    try {
      await api("configure", { id: t.id, ...next });
    } catch (e) {
      notice(e);
    } finally {
      save(false);
    }
  }
  const locked = busy || saving || !!t.merged;
  const short = (
    [
      ["5-hour", options?.usage.fiveHour],
      ["weekly", options?.usage.weekly],
    ] as const
  ).filter(([, limit]) => limit && limit.left <= 10);
  return (
    <div className="controls row">
      {short.map(([name, limit]) => (
        <p className="warning" role="alert" key={name}>
          {limit!.left <= 0 ? "No" : "Only " + limit!.left + "%"} {name} usage
          left. {resets(limit!.resetsAt)}
        </p>
      ))}
      <select
        aria-label="Model"
        value={t.model}
        disabled={locked}
        onChange={(e) => configure({ model: e.target.value })}
      >
        {!model && (
          <option value={t.model}>{t.model || "Default model"}</option>
        )}
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      <select
        aria-label="Mode"
        title={modes.find((m) => m[0] === mode)?.[2]}
        value={mode}
        disabled={locked}
        onChange={(e) => configure({ mode: e.target.value })}
      >
        {modes.map(([id, name]) => (
          <option
            key={id}
            value={id}
            disabled={id === "auto" && model?.auto === false}
          >
            {name}
          </option>
        ))}
      </select>
      {!!model?.efforts.length && (
        <select
          aria-label="Thinking effort"
          value={t.effort || ""}
          disabled={locked}
          onChange={(e) => configure({ effort: e.target.value })}
        >
          <option value="">Default effort</option>
          {model.efforts.map((e) => (
            <option key={e} value={e}>
              {e[0].toUpperCase() + e.slice(1)} effort
            </option>
          ))}
        </select>
      )}
      <span className="grow" />
      <Usage label="5h" limit={options?.usage.fiveHour || null} />
      <Usage label="Week" limit={options?.usage.weekly || null} />
    </div>
  );
}
