import { KeyboardEvent, useEffect, useState } from "react";
import { api, Task } from "./model";

type Skill = { name: string; description: string; hint?: string };
const known = new Map<string, Skill[]>();

/** Suggestions while the message is a "/" command that has no space yet. */
export function useSkills(
  task: Task,
  text: string,
  write: (text: string) => void,
) {
  const query = /^\/(\S*)$/.exec(text)?.[1].toLowerCase();
  const open = query !== undefined;
  const key = task.id + task.provider;
  const [loaded, load] = useState<{
    key: string;
    list?: Skill[];
    error?: string;
  }>({ key: "" });
  const [active, move] = useState(0),
    [dismissed, dismiss] = useState("");
  useEffect(() => {
    if (!open) {
      dismiss("");
      return;
    }
    // Asked again each time, so new skills appear; the last list shows meanwhile.
    let current = true;
    api<Skill[]>("skills", { id: task.id, provider: task.provider })
      .then((list) => {
        known.set(key, list);
        if (current) load({ key, list });
      })
      .catch((e) => current && load({ key, error: String(e) }));
    return () => {
      current = false;
    };
  }, [open, key]);
  useEffect(() => move(0), [query]);
  const list = (loaded.key === key && loaded.list) || known.get(key);
  const matches = open
    ? (list || [])
        .filter((s) => s.name.toLowerCase().includes(query))
        .sort(
          (a, b) =>
            +b.name.toLowerCase().startsWith(query) -
              +a.name.toLowerCase().startsWith(query) ||
            a.name.localeCompare(b.name),
        )
    : [];
  const shown = open && dismissed !== text;
  const index = Math.min(active, Math.max(0, matches.length - 1));
  // Claude Code runs "/name"; Codex recognises a skill by "$name".
  const accept = (skill: Skill) =>
    write((task.provider === "Codex" ? "$" : "/") + skill.name + " ");
  useEffect(() => {
    document
      .getElementById("skill-" + index)
      ?.scrollIntoView({ block: "nearest" });
  }, [index, query]);
  function keys(e: KeyboardEvent) {
    if (!shown || e.nativeEvent.isComposing) return false;
    if (e.key === "Escape") {
      dismiss(text);
    } else if (!matches.length) {
      return false;
    } else if (e.key === "ArrowDown") {
      move((index + 1) % matches.length);
    } else if (e.key === "ArrowUp") {
      move((index + matches.length - 1) % matches.length);
    } else if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
      accept(matches[index]);
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  const menu = shown && (
    <div className="skills" role="listbox" aria-label="Skills">
      {matches.map((s, i) => (
        <div
          key={s.name}
          id={"skill-" + i}
          role="option"
          aria-selected={i === index}
          onMouseMove={() => i !== index && move(i)}
          // Keeps the caret in the message box.
          onMouseDown={(e) => {
            e.preventDefault();
            accept(s);
          }}
        >
          <b>
            /{s.name} <span>{s.hint}</span>
          </b>
          <small>{s.description}</small>
        </div>
      ))}
      {!matches.length && (
        <p>
          {list
            ? "No matching skill"
            : (loaded.key === key && loaded.error) || "Loading skills…"}
        </p>
      )}
    </div>
  );
  return { menu, keys };
}
