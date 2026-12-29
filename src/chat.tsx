import {
  lazy,
  Suspense,
  useState,
  useRef,
  useEffect,
  memo,
  useMemo,
} from "react";
import {
  ArrowUp,
  Paperclip,
  Square,
  ChevronDown,
  ArrowRight,
  Search,
  ShieldCheck,
  Check,
  RotateCcw,
  X,
  MessageCircleQuestion,
  Layers,
  ChevronLeft,
  ChevronRight,
  Loader,
  Circle,
  Clock3,
  MousePointer2,
  Pause,
  GitPullRequest,
  AlertTriangle,
  WifiOff,
  Bot,
  CheckCircle2,
} from "lucide-react";
import Controls from "./Controls";
const RichText = lazy(() => import("./Markdown"));
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import {
  api,
  compose,
  Msg,
  notice,
  prefs,
  save,
  set,
  source,
  Status,
  Task,
  upload,
  useStudio,
  get,
} from "./model";
export const statuses = {
  input: ["Needs input", MessageCircleQuestion],
  approval: ["Needs approval", ShieldCheck],
  working: ["Working", Loader],
  queued: ["Queued", Clock3],
  paused: ["Paused", Pause],
  control: ["User in control", MousePointer2],
  ready: ["Ready for task", Circle],
  review: ["Ready for review", GitPullRequest],
  error: ["Error", AlertTriangle],
  offline: ["Offline", WifiOff],
  stopping: ["Stopping", Loader],
} as const;
export function Badge({ state }: { state: Status }) {
  const [text, Icon] = statuses[state];
  return (
    <span className={"badge " + state}>
      <Icon size={14} />
      {text}
    </span>
  );
}
export function Asset({ asset }: { asset: string }) {
  const [src, show] = useState("");
  useEffect(() => {
    source(asset).then(show).catch(notice);
  }, [asset]);
  return <img src={src || undefined} alt="Artwork" />;
}
function persistent<T>(key: string, start: T) {
  const [value, change] = useState(() => prefs(key, start));
  return [
    value,
    (next: T) => {
      change(next);
      save(key, next);
    },
  ] as const;
}
type Answer = { picks: string[]; custom: string; comment: string };
function ApprovalInfo({ message: m }: { message: Msg }) {
  const details = m.details || {};
  const input = details.input || details;
  const command = input.command;
  const target =
    input.file_path ||
    input.path ||
    input.directory ||
    details.cwd ||
    details.grantRoot;
  const label = command
    ? "Run command"
    : m.operation === "item/fileChange/requestApproval"
      ? "Edit project files"
      : m.operation === "item/permissions/requestApproval"
        ? "Grant permissions for this turn"
        : m.operation === "mcpServer/elicitation/request"
          ? details.message
          : m.operation === "ExitPlanMode"
            ? "Carry out this plan?"
            : m.operation;
  const explanation = details.reason || input.description;
  return (
    <>
      <h3>{String(label || "Permission requested")}</h3>
      {explanation && <p>{String(explanation)}</p>}
      {command && <pre>{String(command)}</pre>}
      {input.plan && <pre>{String(input.plan)}</pre>}
      {target && <p className="resource">{String(target)}</p>}
      {details.permissions && (
        <pre>{JSON.stringify(details.permissions, null, 2)}</pre>
      )}
      <details
        className="approvalDetails"
        open={!command && !details.permissions && !input.plan}
      >
        <summary>Request details</summary>
        <pre>{JSON.stringify(details, null, 2)}</pre>
      </details>
    </>
  );
}
export function Interaction({ m, id }: { m: Msg; id: string }) {
  const qs = m.questions || [],
    approval = m.kind === "approval";
  const [draft, write] = persistent("answer" + m.id, {
    page: 0,
    answers: qs.map((): Answer => ({ picks: [], custom: "", comment: "" })),
  });
  const { page, answers } = draft,
    q = qs[page],
    a = answers[page],
    busy = useRef(false);
  const [sending, wait] = useState(false);
  function update(p: Partial<Answer>) {
    write({
      page,
      answers: answers.map((v, i) => (i === page ? { ...v, ...p } : v)),
    });
  }
  function choose(label: string) {
    update({
      picks: q.multiple
        ? a.picks.includes(label)
          ? a.picks.filter((x) => x !== label)
          : [...a.picks, label]
        : [label],
      custom: q.multiple ? a.custom : "",
    });
  }
  async function submit(answer: string[] | boolean | null) {
    if (busy.current) return;
    busy.current = true;
    wait(true);
    try {
      await api("answer", { id, key: m.id, answer });
      localStorage.removeItem("answer" + m.id);
      set({ highlight: "" });
    } catch (e) {
      notice(e);
    } finally {
      busy.current = false;
      wait(false);
    }
  }
  const ready = !!a && (a.picks.length > 0 || !!a.custom.trim());
  function next() {
    if (!ready) return;
    if (page + 1 < qs.length) write({ ...draft, page: page + 1 });
    else
      submit(
        answers.map(
          (v) =>
            [...v.picks, v.custom.trim()].filter(Boolean).join(", ") +
            (v.comment.trim() ? " — " + v.comment.trim() : ""),
        ),
      );
  }
  if (m.status !== "pending")
    return (
      <details className="resolved">
        <summary>
          <Check size={15} />
          {m.status === "expired"
            ? "Request cancelled or expired"
            : approval
              ? (m.answer ? "Allowed" : "Denied") + " · " + m.operation
              : (m.answer as string[])?.join(" · ")}
        </summary>
        {approval ? (
          <pre>{JSON.stringify(m.details, null, 2)}</pre>
        ) : (
          qs.map((q, i) => (
            <p key={i}>
              {q.prompt}
              <br />
              <b>{Array.isArray(m.answer) && m.answer[i]}</b>
            </p>
          ))
        )}
      </details>
    );
  return (
    <section
      data-request={m.id}
      aria-label={approval ? "Permission request" : "Agent question"}
      className={"prompt " + (approval ? "permission" : "")}
      tabIndex={0}
      onKeyDown={(e) => {
        if (approval) return;
        if (e.ctrlKey && e.key === "Enter") {
          e.preventDefault();
          next();
        } else if (
          !(e.target instanceof HTMLInputElement) &&
          /^[1-9]$/.test(e.key) &&
          q.options?.[+e.key - 1]
        )
          choose(q.options[+e.key - 1].label);
      }}
    >
      <div className="row">
        <Badge state={approval ? "approval" : "input"} />
        <span className="grow" />
        {qs.length > 1 && (
          <small>
            {page + 1} of {qs.length}
          </small>
        )}
      </div>
      {approval ? (
        <>
          <ApprovalInfo message={m} />
          <div className="row end">
            <button disabled={sending} onClick={() => submit(false)}>
              Deny
            </button>
            <button
              className="gold"
              disabled={sending}
              onClick={() => submit(true)}
            >
              {m.operation === "item/permissions/requestApproval"
                ? "Allow for turn"
                : "Allow once"}
            </button>
          </div>
        </>
      ) : (
        <>
          <h3>{q.prompt}</h3>
          {q.description && <p>{q.description}</p>}
          {q.multiple && <small>Select all that apply</small>}
          {q.options?.map((o, i) => (
            <button
              key={i}
              className={
                "choice " + (a.picks.includes(o.label) ? "picked" : "")
              }
              aria-pressed={a.picks.includes(o.label)}
              onClick={() => choose(o.label)}
              onMouseEnter={() => set({ highlight: o.objectId || "" })}
              onMouseLeave={() => set({ highlight: "" })}
            >
              <span className={"tick " + (q.multiple ? "multi" : "")}>
                {a.picks.includes(o.label) && <Check size={12} />}
              </span>
              {o.asset && <Asset asset={o.asset} />}
              <span>
                {o.label.replace(/\s*\(recommended\)$/i, "")}
                {(o.recommended || /\(recommended\)$/i.test(o.label)) && (
                  <em>Suggested</em>
                )}
                {o.description && <small>{o.description}</small>}
              </span>
            </button>
          ))}
          {(q.custom !== false || !q.options?.length) && (
            <input
              aria-label="Your answer"
              placeholder={
                q.options?.length ? "Something else…" : "Your answer…"
              }
              value={a.custom}
              onChange={(e) =>
                update({
                  custom: e.target.value,
                  picks: q.multiple ? a.picks : [],
                })
              }
            />
          )}
          <input
            className="comment"
            placeholder="Add a comment (optional)"
            value={a.comment}
            onChange={(e) => update({ comment: e.target.value })}
          />
          <div className="row">
            <button onClick={() => submit(null)} disabled={sending}>
              Cancel
            </button>
            <span className="grow" />
            {page > 0 && (
              <button onClick={() => write({ ...draft, page: page - 1 })}>
                <ChevronLeft />
                Back
              </button>
            )}
            <button
              className="primary"
              title="Ctrl + Enter"
              disabled={!ready || sending}
              onClick={next}
            >
              {page === qs.length - 1 ? "Submit answer" : "Continue"}
              <ArrowRight />
            </button>
          </div>
        </>
      )}
    </section>
  );
}
function Restore({ id, message }: { id: string; message: string }) {
  const [asking, ask] = useState(false);
  if (!asking)
    return (
      <button className="restore" onClick={() => ask(true)}>
        <RotateCcw size={13} />
        Restore files to before this
      </button>
    );
  return (
    <div className="prompt">
      <p>
        Put this task's files back as they were before this message? Later edits
        are undone. Close Live first.
      </p>
      <div className="row end">
        <button onClick={() => ask(false)}>Cancel</button>
        <button
          className="danger"
          onClick={() =>
            api("restore", { id, message })
              .then(() => ask(false))
              .catch(notice)
          }
        >
          Restore files
        </button>
      </div>
    </div>
  );
}
const Message = memo(function Message({ m, id }: { m: Msg; id: string }) {
  if (["approval", "question"].includes(m.kind))
    return <Interaction m={m} id={id} />;
  if (m.kind === "tool")
    return (
      <details className="tool">
        <summary>
          <ChevronRight />
          {m.text}
          <span className="grow" />
          {m.interrupted ? (
            "Interrupted"
          ) : m.failed ? (
            <span className="error">Failed</span>
          ) : m.done ? (
            Math.round((m.duration || 0) / 100) / 10 + "s"
          ) : (
            "Running"
          )}
        </summary>
        <pre>{m.details}</pre>
      </details>
    );
  if (m.kind === "plan")
    return (
      <div className="plan">
        {m.details.map((p: any, i: number) => (
          <p key={i}>
            {p.status === "completed" ? "✓" : "○"} {p.step}
          </p>
        ))}
      </div>
    );
  if (m.kind === "artifacts")
    return (
      <button className="jump" onClick={() => set({ view: "Canvas" })}>
        <Layers />
        {m.files!.length === 1 ? m.files![0] : m.files!.length + " files"} on
        the canvas
        {m.skipped ? " (" + m.skipped + " more in Changes)" : ""}
      </button>
    );
  if (m.kind === "notice") return <p className="notice">{m.text}</p>;
  const user = m.kind === "user";
  const raw = <div className="plainText">{m.text}</div>;
  const body =
    m.text && /[\x60*_~#>|[\]\n]/.test(m.text) ? (
      <Suspense fallback={raw}>
        <RichText text={m.text} />
      </Suspense>
    ) : (
      raw
    );
  return (
    <article className={m.kind}>
      {!user && (
        <div className="row byline">
          <Bot size={16} /> {m.kind === "error" ? "Agent error" : "Agent"}{" "}
          <time>
            {new Date(m.time).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        </div>
      )}
      {m.assets?.map((k) => (
        <Asset key={k} asset={k} />
      ))}
      {(m.text?.length || 0) > 1800 ? (
        <details open>
          <summary>Message</summary>
          {body}
        </details>
      ) : (
        body
      )}
      {m.checkpoint && <Restore id={id} message={m.id} />}
    </article>
  );
});
import { useSkills } from "./Skills";

const noMessages: Msg[] = [];
export default function Chat({ task: t }: { task: Task }) {
  const id = t.id,
    list = useStudio((x) => x.chats[id] || noMessages),
    selection = useStudio((x) => x.selected),
    sample = useStudio((x) => x.sample);
  const [draft, write] = persistent("draft" + id, {
    text: "",
    assets: [] as string[],
  });
  const [visible, range] = useState({ startIndex: 0, endIndex: 0 });
  const [query, search] = useState(""),
    [show, find] = useState(false),
    [bottom, atBottom] = useState(true);
  const input = useRef<HTMLInputElement>(null),
    vir = useRef<VirtuosoHandle>(null),
    field = useRef<HTMLTextAreaElement>(null);
  const skills = useSkills(t, draft.text, (text) => write({ ...draft, text }));
  const messages = useMemo(() => {
    const result: Msg[] = [];
    for (const m of list) {
      if (
        query &&
        !JSON.stringify(m).toLowerCase().includes(query.toLowerCase())
      )
        continue;
      const prev = result.at(-1);
      if (
        m.kind === "tool" &&
        prev?.kind === "tool" &&
        prev.text?.split(" ×")[0] === m.text &&
        prev.done &&
        !prev.failed &&
        !m.failed &&
        !prev.interrupted &&
        !m.interrupted &&
        m.done
      ) {
        result[result.length - 1] = {
          ...m,
          text: m.text + " ×" + (Number(prev.text?.split(" ×")[1] || 1) + 1),
          details: (prev.details + "\n" + m.details).slice(-20000),
          duration: (m.duration || 0) + (prev.duration || 0),
        };
      } else result.push(m);
    }
    return result;
  }, [list, query]);
  const busy = ["queued", "working", "input", "approval", "stopping"].includes(
    t.status,
  );

  const target = useStudio((st) => st.jumpTo);
  const [inView, seen] = useState<string[]>([]);
  useEffect(() => {
    if (!t.pending.length) return;
    const root = document.querySelector(".history");
    if (!root) return;
    const ids = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const key = (e.target as HTMLElement).dataset.request!;
          if (e.isIntersecting) ids.add(key);
          else ids.delete(key);
        }
        seen([...ids]);
      },
      { root },
    );
    root.querySelectorAll("[data-request]").forEach((n) => observer.observe(n));
    return () => observer.disconnect();
  }, [visible, query, t.pending.join(), messages.length]);
  const hidden = t.pending.filter((k) => !inView.includes(k));
  useEffect(() => {
    if (target?.task !== id) return;
    if (query) {
      search("");
      return;
    }
    const idx = messages.findIndex((m) => m.id === target.key);
    if (idx < 0) return;
    vir.current?.scrollToIndex({ index: idx, align: "start" });
    const timer = window.setTimeout(() => {
      document
        .querySelector<HTMLElement>(
          '[data-request="' + CSS.escape(target.key) + '"]',
        )
        ?.focus({ preventScroll: true });
      if (get().jumpTo === target) set({ jumpTo: undefined });
    }, 100);
    return () => clearTimeout(timer);
  }, [target, id, query, messages.length]);
  async function send() {
    if (
      !draft.text.trim() ||
      t.status === "control" ||
      t.status === "stopping" ||
      t.merged ||
      (sample && !busy)
    )
      return;
    try {
      await api("send", { id, ...draft });
      write({ text: "", assets: [] });
      search("");
      setTimeout(
        () => vir.current?.scrollToIndex({ index: "LAST", align: "end" }),
        100,
      );
    } catch (e) {
      notice(e);
    }
  }
  const queued = t.followups || [];
  // Queued text goes back to the message box, so clearing the queue loses none.
  async function reclaim() {
    if (!queued.length) return;
    compose(
      id,
      queued.map((q) => q.text).join("\n"),
      queued.flatMap((q) => q.assets || []),
    );
    await api("unqueue", { id });
  }
  function attach(keys: string[], text = "") {
    compose(id, text, keys);
  }
  useEffect(() => {
    const add = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail.id !== id) return;
      write(detail.draft);
      field.current?.focus();
    };
    window.addEventListener("compose", add);
    return () => window.removeEventListener("compose", add);
  }, [id]);
  useEffect(() => {
    if (bottom && !query && list.at(-1)?.kind === "agent") {
      const token = requestAnimationFrame(() =>
        vir.current?.scrollToIndex({ index: "LAST", align: "end" }),
      );
      return () => cancelAnimationFrame(token);
    }
  }, [list]);
  const currentTool =
    t.status === "working"
      ? list.findLast((m) => m.kind === "tool" && !m.done)
      : null;
  const last = list.findLast((m) => m.kind === "user");
  return (
    <div className="chat">
      <div className="chathead row">
        <div className="grow">
          <h3>{t.name}</h3>
          <Badge state={t.status} />
        </div>
        <button
          title="Search messages"
          onClick={() => {
            find(!show);
            search("");
          }}
        >
          <Search />
        </button>
      </div>
      {show && (
        <input
          autoFocus
          placeholder="Search this conversation"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      )}
      {!messages.length ? (
        <div className="empty grow">
          <Bot size={34} />
          <h3>{query ? "No matching messages" : "What are we building?"}</h3>
          <p>
            {query
              ? "Try another search."
              : "Describe a task or attach a canvas selection to get started."}
          </p>
        </div>
      ) : (
        <Virtuoso
          className="history"
          rangeChanged={range}
          ref={vir}
          data={messages}
          initialTopMostItemIndex={{ index: messages.length - 1, align: "end" }}
          atBottomStateChange={atBottom}
          atBottomThreshold={65}
          followOutput={(isBottom) => (isBottom ? "auto" : false)}
          increaseViewportBy={300}
          computeItemKey={(_, m) => m.id}
          itemContent={(_, m) => (
            <div className="message">
              <Message m={m} id={id} />
            </div>
          )}
        />
      )}
      {hidden.length > 0 && (
        <button
          className="jump"
          onClick={() => set({ jumpTo: { task: id, key: hidden[0] } })}
        >
          <MessageCircleQuestion />
          Jump to{" "}
          {list.find((m) => m.id === hidden[0])?.kind === "approval"
            ? "approval"
            : "question"}
          {hidden.length > 1 ? " (" + hidden.length + ")" : ""}
        </button>
      )}
      {t.status === "working" && (
        <div className="row working progressline">
          <Loader />
          {currentTool?.text ? currentTool.text + "…" : "Agent is working…"}
        </div>
      )}
      {t.status === "review" && (
        <button className="jump" onClick={() => set({ view: "Changes" })}>
          Review changes <ArrowRight />
        </button>
      )}
      {t.status === "ready" && (
        <div className="readyline row">
          <CheckCircle2 size={14} />
          {t.merged ? "Merged · Create a new task" : "Ready for your next task"}
        </div>
      )}
      {["error", "offline", "paused"].includes(t.status) && last && (
        <button
          onClick={() =>
            write({ text: last.text || "", assets: last.assets || [] })
          }
        >
          <RotateCcw />
          Restore last prompt
        </button>
      )}
      {queued.length > 0 && (
        <div className="queued">
          <div className="row">
            <small className="grow">
              {busy
                ? "Queued, sent after this turn"
                : "Queued messages are on hold"}
            </small>
            <button onClick={() => reclaim().catch(notice)}>Edit</button>
          </div>
          {queued.map((q, i) => (
            <p key={i}>{q.text}</p>
          ))}
        </div>
      )}
      <div className="composer">
        {skills.menu}
        {draft.assets.length > 0 && (
          <div className="row attachments">
            {draft.assets.map((k) => (
              <button
                key={k}
                onClick={() =>
                  write({
                    ...draft,
                    assets: draft.assets.filter((y) => y !== k),
                  })
                }
              >
                <Asset asset={k} />
                <X />
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={field}
          disabled={t.merged}
          placeholder={
            sample
              ? "Example conversation"
              : t.pending.length
                ? "Answer the request above…"
                : "Message " + t.provider + "…"
          }
          value={draft.text}
          onChange={(e) => write({ ...draft, text: e.target.value })}
          onKeyDown={(e) => {
            if (skills.keys(e)) return;
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              send();
            }
          }}
          onPaste={(e) => {
            const f = e.clipboardData.files[0];
            if (f)
              upload(f)
                .then((k) => attach([k]))
                .catch(notice);
          }}
        />
        <div className="row">
          <input
            hidden
            ref={input}
            type="file"
            accept="image/*"
            multiple
            onChange={(e) => {
              Promise.all(Array.from(e.target.files || []).map(upload))
                .then((keys) => attach(keys))
                .catch(notice);
              e.target.value = "";
            }}
          />
          <button title="Attach image" onClick={() => input.current?.click()}>
            <Paperclip />
          </button>
          <button
            disabled={!selection.length}
            title="Attach canvas selection"
            onClick={() => {
              const items = get().data.boards[t.root].items.filter((i) =>
                selection.includes(i.id),
              );
              attach(
                items.flatMap((i) => (i.asset ? [i.asset] : [])),
                "\nCanvas: " +
                  items
                    .map((i) => (i.text || i.type) + " [" + i.id + "]")
                    .join(", "),
              );
            }}
          >
            <Layers />
          </button>
          <span className="grow" />
          {busy && (
            <button
              className="stop"
              title="Stop agent"
              onClick={() =>
                reclaim()
                  .then(() => api("stop", { id }))
                  .catch(notice)
              }
            >
              <Square fill="currentColor" size={13} />
            </button>
          )}
          <button
            className="primary"
            aria-label={busy ? "Queue message" : "Send"}
            title={busy ? "Send after this turn" : "Send"}
            disabled={
              !draft.text.trim() ||
              t.merged ||
              t.status === "control" ||
              t.status === "stopping" ||
              (sample && !busy)
            }
            onClick={send}
          >
            <ArrowUp />
          </button>
        </div>
      </div>
      <Controls task={t} />
      {t.usage && (
        <small className="usage">
          {t.usage.total?.totalTokens ?? t.usage.tokens} tokens{" "}
          {t.usage.cost != null && " · $" + Number(t.usage.cost).toFixed(3)}
        </small>
      )}
    </div>
  );
}
