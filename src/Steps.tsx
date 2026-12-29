import { ChevronRight } from "lucide-react";
import { Msg } from "./model";

/** Puts each unbroken run of tool calls into one entry. */
export function fold(list: Msg[]) {
  const result: Msg[] = [];
  let run: Msg[] = [];
  const flush = () => {
    if (run.filter(finished).length > 1)
      result.push({
        ...run[0],
        id: "steps:" + run[0].id,
        kind: "steps",
        steps: run,
      });
    else result.push(...run);
    run = [];
  };
  for (const m of list) {
    if (m.kind === "tool") run.push(m);
    else {
      flush();
      result.push(m);
    }
  }
  flush();
  return result;
}

const finished = (m: Msg) => !!m.done && !m.failed && !m.interrupted;

function time(ms: number) {
  const seconds = ms / 1000;
  return seconds < 60
    ? Math.round(seconds * 10) / 10 + "s"
    : Math.floor(seconds / 60) + "m " + Math.round(seconds % 60) + "s";
}

// Conversations saved before titles were added hold the raw tool name.
const title = (text = "") =>
  text.replace(/^mcp__(.+?)__(.+)$/, (_, server, tool) =>
    [server, tool.replace(server + "-", "")]
      .map((w) => w[0].toUpperCase() + w.slice(1).replace(/[_-]/g, " "))
      .join(" · "),
  );

export function Tool({ m }: { m: Msg }) {
  return (
    <details className="tool">
      <summary>
        <ChevronRight />
        <span className="title grow">{title(m.text)}</span>
        {m.interrupted ? (
          "Interrupted"
        ) : m.failed ? (
          <span className="error">Failed</span>
        ) : m.done ? (
          time(m.duration || 0)
        ) : (
          "Running"
        )}
      </summary>
      <pre>{m.details}</pre>
    </details>
  );
}

/** Finished steps fold away. Running and failed ones stay in view. */
export function Steps({ steps }: { steps: Msg[] }) {
  const done = steps.filter(finished);
  const count = (n: number, one: string) => n + " " + one + (n > 1 ? "s" : "");
  const files = new Set(done.flatMap((m) => m.edited || [])).size;
  const commands = done.filter((m) => m.step === "command").length;
  const summary = [
    count(done.length, "step"),
    files && "edited " + count(files, "file"),
    commands && count(commands, "command"),
    "last: " + title(done.at(-1)!.text),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="steps">
      <details className="tool">
        <summary>
          <ChevronRight />
          <span className="title grow">{summary}</span>
          {time(done.reduce((sum, m) => sum + (m.duration || 0), 0))}
        </summary>
        {done.map((m) => (
          <Tool key={m.id} m={m} />
        ))}
      </details>
      {steps
        .filter((m) => !finished(m))
        .map((m) => (
          <Tool key={m.id} m={m} />
        ))}
    </div>
  );
}
