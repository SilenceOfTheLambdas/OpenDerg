import { lazy, Suspense, useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  api,
  compose,
  desktop,
  get,
  Item,
  notice,
  openFile,
  select,
} from "./model";
import { Asset } from "./chat";

import Sprite from "./Sprite";

const RichText = lazy(() => import("./Markdown"));

export default function Artifact({
  item,
  close,
}: {
  item: Item;
  close: () => void;
}) {
  const file = item.file!,
    id = item.task!;
  const page = /\.html?$/i.test(file);
  const [content, show] = useState<{
    text?: string;
    asset?: string;
    audio?: string;
  }>();
  const [animate, play] = useState(false);
  const [error, fail] = useState("");
  useEffect(() => {
    api("read", { id, file })
      .then(show)
      .catch((e) => fail(String(e)));
    const escape = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [id, file, item.asset]);

  function attach() {
    compose(
      get().active,
      "Project file: res://" + file,
      item.asset ? [item.asset] : [],
    );
    close();
  }
  const url =
    "artifact://localhost/" +
    id +
    "/" +
    file.split("/").map(encodeURIComponent).join("/");
  return (
    <div className="artifact" role="dialog" aria-label={file}>
      <div className="row bar">
        <b className="grow">{file}</b>
        {content?.asset && (
          <button onClick={() => play(!animate)}>
            {animate ? "Show image" : "Animate frames"}
          </button>
        )}
        <button onClick={attach}>Attach to chat</button>
        {/\.tscn$/i.test(file) && (
          <button
            onClick={() =>
              api("godot", {
                id,
                action: "open_scene",
                file: "res://" + file,
              })
                .then(() => notice("Opened in the Live display"))
                .catch(notice)
            }
          >
            Open in Godot
          </button>
        )}
        <button
          onClick={() =>
            select(id)
              .then(() => openFile(file))
              .catch(notice)
          }
        >
          Open in Files
        </button>
        <button title="Close preview" onClick={close}>
          <X />
        </button>
      </div>
      <div className="artifactbody">
        {page && content ? (
          <iframe
            title={file}
            sandbox="allow-scripts"
            // The browser example has no file server.
            {...(desktop ? { src: url } : { srcDoc: content.text })}
          />
        ) : content?.asset && animate ? (
          <Sprite asset={content.asset} />
        ) : content?.asset ? (
          <Asset asset={content.asset} />
        ) : content?.audio ? (
          <audio controls src={content.audio} />
        ) : /\.svg$/i.test(file) && content ? (
          <img
            alt={file}
            src={"data:image/svg+xml," + encodeURIComponent(content.text || "")}
          />
        ) : /\.md$/i.test(file) && content ? (
          <Suspense fallback={null}>
            <RichText text={content.text || ""} />
          </Suspense>
        ) : content ? (
          <pre>{content.text}</pre>
        ) : (
          <div className="empty">
            {error ? "No preview for this file. " + error : "Opening…"}
          </div>
        )}
      </div>
    </div>
  );
}
