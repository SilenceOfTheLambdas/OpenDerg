use super::*;
const INSTRUCTIONS:&str="You are a game development agent working in an isolated Git worktree. Use openderg MCP ask_user for decisions and visual choices. Use the canvas for designs, and remove outdated items with delete_objects. Files you create or change in the worktree appear on the canvas automatically; save mockups and prototypes under artifacts/ as images or self-contained HTML. Use the Godot tools for editor actions, only operate on the private display. Do not change branches, merge, or touch the managed addons/openderg_bridge. Report any unsaved editor changes.";
pub fn enqueue(h: &Shared, id: &str, a: V) -> Result<V> {
    {
        let mut x = h.lock().unwrap();
        let busy = x.runs.contains_key(id) || x.task(id)?.queue.is_some();
        let t = x.task(id)?;
        ensure!(
            !t.archived && !t.merged && !matches!(t.status.as_str(), "control" | "stopping"),
            "This task is busy or closed"
        );
        ensure!(!s(&a["text"]).trim().is_empty(), "Write a message");
        if busy {
            ensure!(t.followups.len() < 10, "Ten messages are already queued");
            x.edit(id)?.followups.push(a);
        } else {
            start(&mut x, id, a)?;
        }
        x.save()?;
    }
    schedule(h);
    Ok(V::Null)
}
/// Record the message in the transcript and hand it to the scheduler.
fn start(x: &mut Hub, id: &str, mut a: V) -> Result<()> {
    let message = x.msg(
        id,
        json!({"kind":"user","text":a["text"],"assets":a["assets"]}),
    )?;
    a["message"] = json!(message);
    let t = x.edit(id)?;
    t.queue = Some(a);
    t.status = "queued".into();
    t.updated = now();
    Ok(())
}
pub fn schedule(h: &Shared) {
    let mut x = h.lock().unwrap();
    while x.runs.len() < x.data.settings["limit"].as_u64().unwrap_or(2).clamp(1, 12) as usize {
        let Some(t) = x
            .data
            .tasks
            .iter_mut()
            .filter(|t| t.queue.is_some())
            .min_by_key(|t| t.updated)
        else {
            break;
        };
        let a = t.queue.take().unwrap();
        t.status = "working".into();
        let t = t.clone();
        x.runs.insert(t.id.clone(), 0);
        let _ = x.save();
        let h = h.clone();
        thread::spawn(move || {
            artifacts::begin(&h, &t);
            if let Err(e) = checkpoint::save(&h, &t, s(&a["message"])) {
                let x = h.lock().unwrap();
                let _ = x.msg(
                    &t.id,
                    json!({"kind":"error","text":format!("No checkpoint for this turn: {e:#}")}),
                );
            }
            let res = run(&h, &t, &a);
            // A terminated provider will never send completion events for its open tools.
            {
                let x = h.lock().unwrap();
                let _ = x.close_tools(&t.id);
            }
            if let Err(e) = artifacts::publish(&h, &t.id) {
                let x = h.lock().unwrap();
                let _ = x.msg(
                    &t.id,
                    json!({"kind":"error","text":format!("Canvas not updated: {e:#}")}),
                );
            }
            h.lock().unwrap().baselines.remove(&t.id);
            let changed = project::changed(&t);
            {
                let mut x = h.lock().unwrap();
                let id = &t.id;
                x.runs.remove(id);
                let status = x.task(id).unwrap().status.clone();
                let _ = x.expire(id);
                let state = match (status.as_str(), res) {
                    ("control", _) => "control",
                    ("stopping", _) => "paused",
                    (_, Err(e)) => {
                        let _ = x.msg(id, json!({"kind":"error","text":format!("{e:#}")}));
                        if e.downcast_ref::<std::io::Error>().is_some() {
                            "offline"
                        } else {
                            "error"
                        }
                    }
                    _ if changed => "review",
                    _ => "ready",
                };
                let t = x.edit(id).unwrap();
                t.status = state.into();
                t.updated = now();
                // After a failure or a takeover the queue waits for the user.
                if matches!(state, "ready" | "review") && !t.followups.is_empty() {
                    let next = t.followups.remove(0);
                    if let Err(e) = start(&mut x, id, next) {
                        let _ = x.msg(id, json!({"kind":"error","text":format!("{e:#}")}));
                    }
                }
                let _ = x.save();
            }
            schedule(&h);
        });
    }
}
pub fn request(h: &Shared, id: &str, mut m: V) -> Result<mpsc::Receiver<V>> {
    // Show what the question is about before asking it.
    let _ = artifacts::publish(h, id);
    let (tx, rx) = mpsc::channel();
    let mut x = h.lock().unwrap();
    ensure!(
        x.runs.contains_key(id) && !matches!(x.task(id)?.status.as_str(), "control" | "stopping"),
        "Inactive task"
    );
    m["status"] = json!("pending");
    let approval = m["kind"] == "approval";
    if !approval {
        let qs = m["questions"].as_array().context("Missing question list")?;
        ensure!(!qs.is_empty(), "Empty question list");
        for q in qs {
            ensure!(!s(&q["prompt"]).trim().is_empty(), "Missing prompt");
            ensure!(
                q["description"].is_null() || q["description"].is_string(),
                "Invalid description"
            );
            if !q["options"].is_null() {
                for o in q["options"].as_array().context("Invalid options")? {
                    ensure!(
                        !s(&o["label"]).trim().is_empty()
                            && (o["description"].is_null() || o["description"].is_string()),
                        "Invalid option"
                    )
                }
            }
        }
    }
    let key = x.msg(id, m)?;
    x.answers.insert(key.clone(), tx);
    let t = x.edit(id)?;
    t.pending.push(key);
    if approval || t.status != "approval" {
        t.status = if approval { "approval" } else { "input" }.into()
    }
    x.save()?;
    Ok(rx)
}
fn questions(q: &V) -> V {
    json!(q.as_array().into_iter().flatten().map(|v|json!({"id":v["id"],"prompt":v.get("question").unwrap_or(&v["prompt"]),"description":v["header"],"multiple":v["multiSelect"]==true||v["multiple"]==true,"custom":v["isOther"]!=false,"options":v["options"]})).collect::<Vec<_>>())
}
fn native(
    h: &Shared,
    id: &str,
    v: &V,
    claude: bool,
    stdin: Arc<Mutex<std::process::ChildStdin>>,
) -> Result<()> {
    let p = if claude { &v["request"] } else { &v["params"] };
    let key = if claude { &v["request_id"] } else { &v["id"] };
    let ask = p["tool_name"] == "AskUserQuestion" || s(&v["method"]).ends_with("requestUserInput");
    let q = questions(if claude {
        &p["input"]["questions"]
    } else {
        &p["questions"]
    });
    let rx = request(
        h,
        id,
        if ask {
            json!({"kind":"question","questions":q,"providerRequestId":key})
        } else {
            json!({"kind":"approval","operation":if claude{&p["tool_name"]}else{&v["method"]},"details":p,"providerRequestId":key})
        },
    )?;
    let key = key.clone();
    let leaves_plan = claude && p["tool_name"] == "ExitPlanMode";
    let (hub, task) = (h.clone(), id.to_owned());
    let elicitation = v["method"] == "mcpServer/elicitation/request";
    let mut input = p["input"].clone();
    let permissions = p["permissions"].clone();
    thread::spawn(move || {
        let Ok(answer) = rx.recv() else { return };
        if leaves_plan && answer == true {
            // Otherwise the next message would start planning again.
            let mut x = hub.lock().unwrap();
            if let Ok(t) = x.edit(&task) {
                t.mode = "manual".into();
                let _ = x.save();
            }
        }
        let mut answers = json!({});
        if ask && !answer.is_null() {
            for (i, item) in q.as_array().unwrap().iter().enumerate() {
                answers[if claude {
                    s(&item["prompt"])
                } else {
                    s(&item["id"])
                }] = if claude {
                    answer[i].clone()
                } else {
                    json!({"answers":[answer[i]]})
                }
            }
        }
        let reply = if claude {
            if ask {
                input["answers"] = answers
            }
            let result = if answer == true || (ask && !answer.is_null()) {
                json!({"behavior":"allow","updatedInput":input})
            } else {
                json!({"behavior":"deny","message":"User declined"})
            };
            json!({"type":"control_response","response":{"subtype":"success","request_id":key,"response":result}})
        } else {
            let result = if elicitation {
                json!({"action":if answer==true{"accept"}else{"decline"},"content":{}})
            } else if ask {
                json!({"answers":answers})
            } else if permissions.is_object() {
                json!({"permissions":if answer==true{permissions}else{json!({})},"scope":"turn"})
            } else {
                json!({"decision":if answer==true{"accept"}else{"decline"}})
            };
            json!({"id":key,"result":result})
        };
        let _ = writeln!(stdin.lock().unwrap(), "{reply}");
    });
    Ok(())
}
/// Manual asks before any edit, plan only reads, auto edits the worktree and has
/// Codex review anything that needs to leave the sandbox.
fn codex_turn(t: &Task, thread: &V, session: &V, input: &[V]) -> V {
    let auto = t.mode == "auto";
    let model = if t.model.is_empty() {
        thread["model"].clone()
    } else {
        json!(t.model)
    };
    let mut turn = json!({
        "threadId": session,
        "input": input,
        "approvalPolicy": "on-request",
        "approvalsReviewer": if auto { "auto_review" } else { "user" },
        "sandboxPolicy": {"type": if auto { "workspaceWrite" } else { "readOnly" }},
    });
    let effort = if t.effort.is_empty() {
        V::Null
    } else {
        json!(t.effort)
    };
    if !t.model.is_empty() {
        turn["model"] = model.clone();
    }
    if !effort.is_null() {
        turn["effort"] = effort.clone();
    }
    // Sent on every turn: a resumed thread otherwise stays in plan mode.
    if model.is_string() {
        turn["collaborationMode"] = json!({
            "mode": if t.mode == "plan" { "plan" } else { "default" },
            "settings": {"model": model, "reasoning_effort": effort, "developer_instructions": null},
        });
    }
    turn
}
fn send(w: &Arc<Mutex<std::process::ChildStdin>>, v: V) -> Result<()> {
    writeln!(w.lock().unwrap(), "{v}")?;
    Ok(())
}
struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        unsafe {
            libc::kill(-(self.0.id() as i32), libc::SIGKILL);
        }
        let _ = self.0.wait();
    }
}
fn run(h: &Shared, t: &Task, a: &V) -> Result<()> {
    let id = &t.id;
    let claude = t.provider == "Claude Code";
    let temp = tempfile::tempdir()?;
    let sock = temp.path().join("agent.sock");
    let listener = UnixListener::bind(&sock)?;
    let mut mcp = json!({"command":std::env::current_exe()?,"args":["--mcp",sock]});
    // Codex starts tool servers with a filtered environment. Keep the library
    // path so bundled or project-local WebKit still loads.
    if let Ok(path) = std::env::var("LD_LIBRARY_PATH") {
        mcp["env"] = json!({"LD_LIBRARY_PATH": path});
    }
    let mut prompt = s(&a["text"]).to_owned();
    let mut images = vec![];
    {
        let x = h.lock().unwrap();
        for asset in a["assets"].as_array().into_iter().flatten() {
            let path = project::file(&x.dir.join("assets"), s(asset))?;
            if claude {
                let data = project::asset(&x, &json!({"key":asset}))?;
                let (mime, b64) = s(&data).split_once(';').unwrap();
                images.push(json!({"type":"image","source":{"type":"base64","media_type":&mime[5..],"data":&b64[7..]}}))
            } else {
                images.push(json!({"type":"localImage","path":path}))
            }
        }
    }
    {
        let mut x = h.lock().unwrap();
        let brief = x.data.briefs.get(&t.root).cloned().unwrap_or_default();
        // Sent once per task, and again after an edit.
        if brief != t.briefed {
            let note = if brief.is_empty() {
                "The project brief was removed.".into()
            } else {
                format!("Project brief (applies to all work here):\n{brief}")
            };
            // A "/command" is only recognised at the very start of the message.
            prompt = if prompt.starts_with('/') {
                format!("{prompt}\n\n{note}")
            } else {
                format!("{note}\n\n{prompt}")
            };
            x.edit(id)?.briefed = brief;
        }
    }
    if t.restored {
        prompt.push_str("\n\n(Note: the project files were restored to an earlier checkpoint. Read them again before relying on earlier changes.)");
        h.lock().unwrap().edit(id)?.restored = false;
    }
    if let Some(board) = a.get("selection") {
        prompt.push_str(&format!("\nCanvas selection: {board}"));
    }
    #[cfg(test)]
    let (mut cmd, mcp) = super::tests::provider_command(claude, a, mcp)?;
    #[cfg(not(test))]
    let mut cmd = Command::new(if claude { "claude" } else { "codex" });
    if claude {
        cmd.args([
            "-p",
            "--verbose",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--include-partial-messages",
            "--permission-prompt-tool",
            "stdio",
            // Same three question-only tools that Codex runs without asking.
            "--allowedTools",
            "mcp__openderg__ask_user,mcp__openderg__present_choices,mcp__openderg__request_feedback",
            "--append-system-prompt",
            INSTRUCTIONS,
            "--mcp-config",
            &json!({"mcpServers":{"openderg":mcp}}).to_string(),
        ]);
        if !t.session.is_empty() {
            cmd.args(["--resume", &t.session]);
        }
        if !t.model.is_empty() {
            cmd.args(["--model", &t.model]);
        }
        if !t.effort.is_empty() {
            cmd.args(["--effort", &t.effort]);
        }
        cmd.args([
            "--permission-mode",
            if t.mode.is_empty() { "manual" } else { &t.mode },
        ]);
    } else {
        cmd.arg("app-server");
    }
    let mut proc = Process(
        cmd.current_dir(&t.path)
            .process_group(0)
            .env_remove("WAYLAND_DISPLAY")
            .env_remove("DISPLAY")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .context("Provider failed to start")?,
    );
    let pid = proc.0.id() as i32;
    h.lock().unwrap().runs.insert(id.clone(), pid);
    bridge::serve(h.clone(), id.clone(), pid, listener)?;
    let mut err = proc.0.stderr.take().unwrap();
    let tail = Arc::new(Mutex::new(String::new()));
    let log = tail.clone();
    thread::spawn(move || {
        let mut buf = [0; 4096];
        while let Ok(n) = err.read(&mut buf) {
            if n == 0 {
                break;
            }
            *log.lock().unwrap() = String::from_utf8_lossy(&buf[..n]).into()
        }
    });
    let w = Arc::new(Mutex::new(proc.0.stdin.take().unwrap()));
    images.insert(0, json!({"type":"text","text":prompt}));
    if claude {
        send(
            &w,
            json!({"type":"user","message":{"role":"user","content":images}}),
        )?;
    } else {
        send(
            &w,
            json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"openderg","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}}}),
        )?;
    }
    let mut stream = String::new();
    let mut mid = uid();
    let mut last = 0;
    let mut tools = HashMap::new();
    let plan_id = uid();
    for line in BufReader::new(proc.0.stdout.take().unwrap()).lines() {
        let line = line?;
        let Ok(v) = serde_json::from_str::<V>(&line) else {
            continue;
        };
        let method = s(&v["method"]);
        let p = &v["params"];
        let kind = s(&v["type"]);
        if kind == "control_request" && v["request"]["subtype"] != "can_use_tool" {
            send(
                &w,
                json!({"type":"control_response","response":{"subtype":"error","request_id":v["request_id"],"error":"Unsupported request"}}),
            )?;
            continue;
        }
        if !claude && v["error"].is_object() {
            bail!("{}", v["error"])
        }
        if !claude && method.is_empty() {
            match v["id"].as_i64() {
                Some(1) => {
                    send(&w, json!({"method":"initialized"}))?;
                    // These tools only put a question to the user, so they need no
                    // separate permission. Every other tool asks first.
                    let mut server = mcp.clone();
                    for tool in ["ask_user", "present_choices", "request_feedback"] {
                        server["tools"][tool]["approval_mode"] = json!("approve");
                    }
                    let mut args = json!({"cwd":t.path,"config":{"mcp_servers":{"openderg":server}},"developerInstructions":INSTRUCTIONS,"sandbox":if t.mode=="auto"{"workspace-write"}else{"read-only"},"approvalPolicy":"on-request"});
                    if !t.model.is_empty() {
                        args["model"] = json!(t.model)
                    }
                    if !t.session.is_empty() {
                        args["threadId"] = json!(t.session)
                    }
                    send(
                        &w,
                        json!({"id":2,"method":if t.session.is_empty(){"thread/start"}else{"thread/resume"},"params":args}),
                    )?
                }
                Some(2) => {
                    let session = &v["result"]["thread"]["id"];
                    let mut x = h.lock().unwrap();
                    x.edit(id)?.session = s(session).into();
                    x.save()?;
                    send(
                        &w,
                        json!({"id":3,"method":"turn/start","params":codex_turn(t, &v["result"], session, &images)}),
                    )?
                }
                _ => {}
            }
            continue;
        }
        if kind == "control_request" || (!claude && !v["id"].is_null()) {
            if (claude && v["request"]["subtype"] == "can_use_tool")
                || method.ends_with("requestApproval")
                || method.ends_with("requestUserInput")
                || (method == "mcpServer/elicitation/request"
                    && v["params"]["_meta"]["codex_approval_kind"] == "mcp_tool_call")
            {
                native(h, id, &v, claude, w.clone())?
            } else {
                send(
                    &w,
                    json!({"id":v["id"],"error":{"code":-32601,"message":"Unsupported provider request"}}),
                )?
            }
            continue;
        }
        let mut x = h.lock().unwrap();
        if kind == "control_cancel_request" || method == "serverRequest/resolved" {
            for key in x.task(id)?.pending.clone() {
                if x.get(&key)?["providerRequestId"]
                    == *if claude {
                        &v["request_id"]
                    } else {
                        &p["requestId"]
                    }
                {
                    x.resolve(id, &key, V::Null)?
                }
            }
            continue;
        }
        if kind == "assistant" && v["message"]["usage"].is_object() {
            x.edit(id)?.usage = json!({"tokens":v["message"]["usage"]["input_tokens"]});
            x.save()?;
        }
        if kind == "system" && v["subtype"] == "init" {
            x.edit(id)?.session = s(&v["session_id"]).into();
            x.save()?
        }
        let delta = if claude {
            s(&v["event"]["delta"]["text"])
        } else if method == "item/agentMessage/delta" {
            s(&p["delta"])
        } else {
            ""
        };
        let mut complete = false;
        if !delta.is_empty() {
            stream.push_str(delta)
        }
        if kind == "assistant" {
            let text = v["message"]["content"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|i| s(&i["text"]))
                .collect::<String>();
            if !text.is_empty() {
                stream = text
            }
            complete = true
        }
        // Codex reports the finished proposal of plan mode as its own item.
        if method == "item/completed" && matches!(s(&p["item"]["type"]), "agentMessage" | "plan") {
            stream = s(&p["item"]["text"]).into();
            complete = true
        }
        if !stream.is_empty()
            && (complete || now() - last > 45 || kind == "result" || method == "turn/completed")
        {
            x.msg(id, json!({"id":mid,"kind":"agent","text":stream}))?;
            last = now();
        }
        if complete {
            mid = uid();
            stream.clear();
        }
        let items = if claude {
            v["message"]["content"]
                .as_array()
                .cloned()
                .unwrap_or_default()
        } else if method == "item/started" || method == "item/completed" {
            vec![p["item"].clone()]
        } else {
            vec![]
        };
        for item in items {
            let ty = s(&item["type"]);
            if !matches!(
                ty,
                "tool_use"
                    | "tool_result"
                    | "commandExecution"
                    | "fileChange"
                    | "mcpToolCall"
                    | "webSearch"
            ) {
                continue;
            }
            let key = s(if ty == "tool_result" {
                &item["tool_use_id"]
            } else {
                &item["id"]
            })
            .to_owned();
            let (msg, start, name) = tools.entry(key).or_insert_with(|| {
                let title = match ty {
                    "commandExecution" => "Run command",
                    "fileChange" => "Edit files",
                    "webSearch" => "Web search",
                    _ => item["name"]
                        .as_str()
                        .or_else(|| item["tool"].as_str())
                        .unwrap_or(ty),
                };
                (uid(), now(), title.to_owned())
            });
            let done = method == "item/completed" || ty == "tool_result";
            let failed = item["is_error"] == true
                || matches!(s(&item["status"]), "failed" | "declined")
                || item["exitCode"].as_i64().is_some_and(|n| n != 0);
            let details = serde_json::to_string_pretty(&item)?
                .chars()
                .take(8000)
                .collect::<String>();
            x.msg(id,json!({"kind":"tool","id":msg,"text":name,"time":start,"duration":now()-*start,"done":done,"failed":failed,"details":details}))?;
        }
        if method == "turn/plan/updated" {
            x.msg(id, json!({"kind":"plan","id":plan_id,"details":p["plan"]}))?;
        }
        if method == "thread/tokenUsage/updated" {
            x.edit(id)?.usage = p["tokenUsage"].clone();
            x.save()?
        }
        if kind == "result" {
            x.edit(id)?.usage =
                json!({"cost":v["total_cost_usd"],"tokens":v["usage"]["input_tokens"]});
            x.save()?;
            ensure!(v["is_error"] != true, "{}", v["result"]);
            return Ok(());
        }
        if method == "turn/completed" {
            ensure!(p["turn"]["status"] == "completed", "{}", p["turn"]["error"]);
            return Ok(());
        }
    }
    bail!("Provider disconnected. {}", tail.lock().unwrap())
}
