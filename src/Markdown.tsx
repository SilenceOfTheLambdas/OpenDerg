import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { openFile } from "./model";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import highlight from "rehype-highlight";

export default function RichText({ text }: { text: string }) {
  const [done, copied] = useState(false);
  return (
    <Markdown
      urlTransform={(url) =>
        /^(https?:|res:\/\/|[^:]+$)/.test(url) ? url : ""
      }
      remarkPlugins={[gfm]}
      rehypePlugins={[[highlight, { aliases: { python: ["gd", "gdscript"] } }]]}
      components={{
        a: ({ children, href }) => (
          <button
            className="link"
            onClick={() =>
              href && !href.includes("://")
                ? openFile(href)
                : href?.startsWith("res://")
                  ? openFile(href)
                  : navigator.clipboard.writeText(href || "")
            }
          >
            {children}
          </button>
        ),
        pre: ({ children }) => (
          <pre>
            <button
              title="Copy code"
              onClick={(e) => {
                navigator.clipboard.writeText(
                  e.currentTarget.parentElement?.textContent || "",
                );
                copied(true);
                setTimeout(() => copied(false), 1200);
              }}
            >
              {done ? <Check /> : <Copy />}
            </button>
            {children}
          </pre>
        ),
        code: ({ children, className }) =>
          !className &&
          typeof children === "string" &&
          /\.(gd|tscn|tres|png|svg|gdshader)$/.test(children) ? (
            <button className="link" onClick={() => openFile(children)}>
              {children}
            </button>
          ) : (
            <code className={className}>{children}</code>
          ),
      }}
    >
      {text}
    </Markdown>
  );
}
