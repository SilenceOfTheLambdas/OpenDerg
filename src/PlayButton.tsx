import { useState } from "react";
import { Check, Play } from "lucide-react";
import { notice, Task } from "./model";
import { donePlaying, playGame } from "./play";

export function PlayButton({ task: t, ready }: { task: Task; ready: boolean }) {
  const [starting, wait] = useState("");
  if (t.merged || t.archived) return null;
  if (t.status === "control")
    return (
      <button
        className="playgame primary"
        onClick={() => donePlaying(t.id).catch(notice)}
      >
        <Check />
        Done playing
      </button>
    );
  if (!ready && starting !== t.id) return null;
  return (
    <button
      className="playgame"
      disabled={!!starting}
      onClick={async () => {
        wait(t.id);
        try {
          await playGame(t);
        } catch (e) {
          notice(e);
        } finally {
          wait("");
        }
      }}
    >
      <Play />
      {starting === t.id ? "Starting game…" : "Play game"}
    </button>
  );
}
