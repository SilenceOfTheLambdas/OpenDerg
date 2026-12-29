//! Readable titles for the tool calls shown in the conversation.
use super::*;

pub struct Step {
    pub title: String,
    pub kind: &'static str,
    /// Files this step changed, so a run of steps can count them.
    pub edited: Vec<String>,
}

fn step(kind: &'static str, title: impl Into<String>) -> Step {
    Step {
        title: title.into(),
        kind,
        edited: vec![],
    }
}

fn short(text: &str) -> String {
    let line = text.trim().lines().next().unwrap_or("");
    match line.char_indices().nth(70) {
        Some((end, _)) => format!("{}…", &line[..end]),
        None if line.len() < text.trim().len() => format!("{line} …"),
        None => line.into(),
    }
}

fn file(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

/// "notion-query-data-sources" becomes "Query data sources".
fn words(name: &str) -> String {
    let text = name.replace(['_', '-'], " ");
    let mut chars = text.chars();
    chars
        .next()
        .map(|c| c.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}

/// The argument that best says what a call is about.
fn subject(args: &V) -> Option<String> {
    let page = &args["pages"][0]["properties"];
    ["title", "name", "query", "path", "file", "action", "op"]
        .iter()
        .map(|k| &args[k])
        .chain(["title", "Task", "Name"].iter().map(|k| &page[k]))
        .find_map(V::as_str)
        .filter(|v| !v.is_empty())
        .map(short)
}

fn mcp(server: &str, tool: &str, args: &V) -> Step {
    if server == "openderg" {
        let (kind, service) = match tool {
            "add_image" | "add_note" | "create_frame" | "get_selection" | "update_object"
            | "delete_objects" => ("canvas", "Canvas"),
            "ask_user" | "present_choices" | "request_feedback" => ("ask", "OpenDerg"),
            _ => ("godot", "Godot"),
        };
        return step(kind, named(service, tool, args));
    }
    let server = server.strip_prefix("claude_ai_").unwrap_or(server);
    let plain = server.replace('-', "_").to_lowercase();
    let godot = plain.contains("godot");
    let service = if plain == "godot_ai" {
        "Godot AI".into()
    } else {
        words(server)
    };
    // Many servers repeat their own name in every tool.
    let action = tool
        .strip_prefix(&format!("{server}-"))
        .or_else(|| tool.strip_prefix(&format!("{server}_")))
        .unwrap_or(tool);
    step(
        if godot { "godot" } else { "service" },
        named(&service, action, args),
    )
}

fn named(service: &str, action: &str, args: &V) -> String {
    let title = format!("{service} · {}", words(action));
    match subject(args) {
        Some(about) => format!("{title} “{about}”"),
        None => title,
    }
}

fn changes(verb: &str, paths: Vec<String>, added: usize, removed: usize) -> Step {
    let what = match paths.as_slice() {
        [one] => file(one).into(),
        many => format!("{} files", many.len()),
    };
    let mut title = format!("{verb} {what}");
    if added + removed > 0 {
        title.push_str(&format!(" +{added} −{removed}"));
    }
    Step {
        title,
        kind: "edit",
        edited: paths,
    }
}

/// Codex describes what a command reads or searches.
fn command(item: &V) -> Step {
    let actions: Vec<&V> = item["commandActions"]
        .as_array()
        .into_iter()
        .flatten()
        .collect();
    let all = |kind: &str| !actions.is_empty() && actions.iter().all(|a| a["type"] == kind);
    if all("read") {
        let names: Vec<&str> = actions.iter().map(|a| file(s(&a["path"]))).collect();
        return step("read", format!("Read {}", names.join(", ")));
    }
    if all("search") && !s(&actions[0]["query"]).is_empty() {
        return step(
            "search",
            format!("Search for “{}”", short(s(&actions[0]["query"]))),
        );
    }
    if all("listFiles") {
        return step("search", "List files");
    }
    let raw = s(&item["command"]);
    let inner = raw
        .split_once(" -lc ")
        .map_or(raw, |(_, c)| c.trim_matches(['\'', '"']));
    step("command", short(inner))
}

/// A call as either provider reports it. Results carry no title of their own.
pub fn describe(item: &V) -> Step {
    match s(&item["type"]) {
        "commandExecution" => command(item),
        "webSearch" => match s(&item["query"]) {
            "" => step("web", "Search the web"),
            q => step("web", format!("Search the web for “{}”", short(q))),
        },
        "mcpToolCall" => mcp(s(&item["server"]), s(&item["tool"]), &item["arguments"]),
        "fileChange" => {
            let (mut paths, mut added, mut removed) = (vec![], 0, 0);
            for change in item["changes"].as_array().into_iter().flatten() {
                paths.push(s(&change["path"]).to_owned());
                for line in s(&change["diff"]).lines() {
                    added += usize::from(line.starts_with('+') && !line.starts_with("+++"));
                    removed += usize::from(line.starts_with('-') && !line.starts_with("---"));
                }
            }
            if paths.is_empty() {
                step("edit", "Edit files")
            } else {
                changes("Edit", paths, added, removed)
            }
        }
        _ => claude(s(&item["name"]), &item["input"]),
    }
}

fn claude(name: &str, input: &V) -> Step {
    if let Some((server, tool)) = name.strip_prefix("mcp__").and_then(|n| n.split_once("__")) {
        return mcp(server, tool, input);
    }
    let path = s(&input["file_path"]).to_owned();
    let lines = |key: &str| s(&input[key]).lines().count();
    match name {
        "Bash" => step(
            "command",
            match s(&input["description"]) {
                "" => short(s(&input["command"])),
                about => short(about),
            },
        ),
        "Read" => step("read", format!("Read {}", file(&path))),
        "Write" => changes("Write", vec![path], lines("content"), 0),
        "Edit" => changes("Edit", vec![path], lines("new_string"), lines("old_string")),
        "MultiEdit" | "NotebookEdit" => changes("Edit", vec![path], 0, 0),
        "Grep" => step(
            "search",
            format!("Search for “{}”", short(s(&input["pattern"]))),
        ),
        "Glob" => step(
            "search",
            format!("Find files “{}”", short(s(&input["pattern"]))),
        ),
        "WebSearch" => step(
            "web",
            format!("Search the web for “{}”", short(s(&input["query"]))),
        ),
        "WebFetch" => step("web", format!("Open {}", short(s(&input["url"])))),
        "Skill" => step("other", format!("Use skill {}", s(&input["skill"]))),
        "ToolSearch" => step("other", "Load tools"),
        "Task" | "Agent" => step(
            "other",
            format!("Agent: {}", short(s(&input["description"]))),
        ),
        "TodoWrite" => step("other", "Update the task list"),
        "" => step("other", "Tool"),
        other => step("other", words(other)),
    }
}

#[test]
fn titles_say_what_happened() {
    let title = |v: V| describe(&v).title;
    let tool = |name: &str, input: V| json!({"type":"tool_use","name":name,"input":input});
    assert_eq!(
        title(tool(
            "Bash",
            json!({"command":"cargo test","description":"Run the test suite"})
        )),
        "Run the test suite"
    );
    assert_eq!(
        title(tool("mcp__notion__notion-query-data-sources", json!({}))),
        "Notion · Query data sources"
    );
    assert_eq!(
        title(tool(
            "mcp__notion__notion-create-pages",
            json!({"pages":[{"properties":{"Task":"FF-201"}}]})
        )),
        "Notion · Create pages “FF-201”"
    );
    assert_eq!(
        title(tool("mcp__godot-ai__project_run", json!({}))),
        "Godot AI · Project run"
    );
    assert_eq!(
        title(tool("mcp__openderg__screenshot", json!({}))),
        "Godot · Screenshot"
    );
    assert_eq!(
        title(tool(
            "Edit",
            json!({"file_path":"/a/player.gd","old_string":"x","new_string":"y\nz"})
        )),
        "Edit player.gd +2 −1"
    );
    assert_eq!(
        title(
            json!({"type":"commandExecution","command":"/bin/bash -lc 'ls -a'","commandActions":[{"type":"unknown"}]})
        ),
        "ls -a"
    );
    assert_eq!(
        title(
            json!({"type":"commandExecution","command":"cat a","commandActions":[{"type":"read","path":"/p/a.gd"}]})
        ),
        "Read a.gd"
    );
    assert_eq!(
        title(json!({"type":"fileChange","changes":[{"path":"a.gd","diff":"@@\n-1\n+2\n+3"}]})),
        "Edit a.gd +2 −1"
    );
}
