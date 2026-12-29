use super::*;
fn setup() -> Result<(tempfile::TempDir, tokio::runtime::Runtime, Shared, String)> {
    let dir = tempfile::tempdir()?;
    let rt = tokio::runtime::Runtime::new()?;
    let x = Arc::new(Mutex::new(Hub::open(
        dir.path().join("studio"),
        rt.handle().clone(),
    )?));
    let root = dispatch(
        &x,
        "project",
        json!({"root":dir.path().join("game"),"template":"2D"}),
    )?;
    let id = dispatch(
        &x,
        "task",
        json!({"root":root,"name":"Trees","provider":"Codex"}),
    )?;
    Ok((dir, rt, x, s(&id).into()))
}
#[test]
fn review_and_merge() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let t = h.lock().unwrap().task(&id)?.clone();
    project::git(&t.root, &["config", "user.name", "Tester"])?;
    project::git(&t.root, &["config", "user.email", "tester@localhost"])?;
    fs::write(t.path.join("forest.gd"), "extends Node")?;
    assert!(!t.root.join("forest.gd").exists());
    let r = dispatch(&h, "review", json!({"id":id}))?;
    assert!(s(&r["diff"]).contains("forest.gd"));
    fs::write(t.path.join("forest.gd"), "extends Node2D")?;
    assert!(dispatch(&h, "merge", json!({"id":id,"tree":r["tree"]})).is_err());
    let r = dispatch(&h, "review", json!({"id":id}))?;
    dispatch(&h, "merge", json!({"id":id,"tree":r["tree"]}))?;
    assert!(t.root.join("forest.gd").exists());
    Ok(())
}
#[test]
fn interaction_lifecycle() -> Result<()> {
    let (_dir, rt, h, id) = setup()?;
    h.lock().unwrap().runs.insert(id.clone(), 0);
    let rx = agent::request(&h, &id, json!({"kind":"approval"}))?;
    let key = h.lock().unwrap().task(&id)?.pending[0].clone();
    assert!(dispatch(&h, "answer", json!({"id":id,"key":key,"answer":"yes"})).is_err());
    let args = json!({"id":id,"key":key,"answer":false});
    dispatch(&h, "answer", args.clone())?;
    assert_eq!(rx.recv()?, false);
    assert!(dispatch(&h, "answer", args).is_err());
    let _rx = agent::request(
        &h,
        &id,
        json!({"kind":"question","questions":[{"prompt":"Why?"}]}),
    )?;
    let x = h.lock().unwrap();
    let fresh = Hub::open(x.dir.clone(), rt.handle().clone())?;
    assert!(fresh.task(&id)?.pending.is_empty());
    assert_eq!(fresh.task(&id)?.status, "paused");
    Ok(())
}
#[test]
#[ignore]
fn real_live() -> Result<()> {
    let (_dir, rt, h, id) = setup()?;
    let args = json!({"id":id,"software":true});
    let display = dispatch(&h, "launch", args.clone())?;
    use futures_util::StreamExt;
    rt.block_on(async {
        let (mut ws, _) = tokio_tungstenite::connect_async(s(&display["url"])).await?;
        let greeting = tokio::time::timeout(Duration::from_secs(4), ws.next())
            .await?
            .unwrap()?;
        assert!(greeting.into_data().starts_with(b"RFB"));
        Ok::<_, anyhow::Error>(())
    })?;
    let task = h.lock().unwrap().task(&id)?.clone();
    let other = dispatch(
        &h,
        "task",
        json!({"root":task.root,"name":"Other","provider":"Codex"}),
    )?;
    let second = dispatch(&h, "launch", json!({"id":other,"software":true}))?;
    assert_ne!(second["url"], display["url"]);
    let mut result = V::Null;
    for _ in 0..60 {
        thread::sleep(Duration::from_millis(500));
        if let Ok(v) = dispatch(&h, "godot", json!({"id":id,"action":"get_scene_tree"})) {
            result = v;
            break;
        }
    }
    eprintln!("{}", dispatch(&h, "display", args.clone())?["logs"]);
    ensure!(result["name"] == "Main", "No scene: {result}");
    fs::write(task.path.join("probe.gd"),"extends Node2D\nvar score := 27\nfunc _ready():\n    var extra = Node.new()\n    extra.name = 'Spawned'\n    add_child(extra)\n    push_warning('fixture warning')\n")?;
    for action in [
        "attach_script",
        "create_node",
        "save_scene",
        "play",
        "screenshot",
        "stop",
    ] {
        let r = dispatch(
            &h,
            "godot",
            json!({"id":id,"action":action,"class":"Sprite2D","name":"Leaf","file":"res://probe.gd"}),
        )?;
        eprintln!("{action} {r}");
        if action == "play" {
            let mut snapshot = V::Null;
            for _ in 0..25 {
                thread::sleep(Duration::from_millis(400));
                match dispatch(&h, "godot", json!({"id":id,"action":"inspect_runtime"})) {
                    Ok(v) => {
                        snapshot = v;
                        if snapshot["properties"]["score"] == "27" {
                            break;
                        }
                    }
                    Err(e) => eprintln!("{e}"),
                }
            }
            eprintln!("{}", dispatch(&h, "display", args.clone())?["logs"]);
            assert_eq!(snapshot["properties"]["score"], "27", "{snapshot}");
            assert!(snapshot["nodes"]
                .as_array()
                .unwrap()
                .iter()
                .any(|n| n["path"] == "Spawned"));
            assert!(
                snapshot["errors"].to_string().contains("fixture warning"),
                "{snapshot}"
            );
            let diff = dispatch(&h, "review", args.clone())?;
            assert!(!s(&diff["diff"]).contains("openderg_bridge"));
        }
    }
    assert_eq!(
        dispatch(&h, "godot", json!({"action":"get_scene_tree","id":other}))?["children"],
        json!([])
    );
    dispatch(&h, "control", args.clone())?;
    assert!(dispatch(
        &h,
        "godot",
        json!({"action":"click","agent":true,"id":id,"x":20,"y":20})
    )
    .is_err());
    dispatch(&h, "release", args.clone())?;
    dispatch(&h, "shutdown", json!({"id":other}))?;
    // Closing the display must also end a game that is still playing.
    let running = || {
        let path = task.path.to_string_lossy().into_owned();
        fs::read_dir("/proc")
            .unwrap()
            .flatten()
            .filter(|e| {
                fs::read_to_string(e.path().join("cmdline"))
                    .is_ok_and(|c| c.contains(&path) && c.contains("--remote-debug"))
            })
            .count()
    };
    dispatch(&h, "godot", json!({"id":id,"action":"play"}))?;
    for _ in 0..25 {
        if running() > 0 {
            break;
        }
        thread::sleep(Duration::from_millis(200));
    }
    assert_eq!(running(), 1, "No game process");
    thread::sleep(Duration::from_secs(2));
    dispatch(&h, "shutdown", args.clone())?;
    thread::sleep(Duration::from_millis(500));
    assert_eq!(running(), 0, "The game outlived its display");
    ensure!(
        !fs::read_to_string(task.path.join("project.godot"))?.contains(live::PLUGIN),
        "Plugin leaked"
    );
    ensure!(
        fs::read_to_string(task.path.join("main.tscn"))?.contains("Leaf"),
        "Edit missing"
    );
    Ok(())
}
#[test]
fn parallel_providers() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let t = h.lock().unwrap().task(&id)?.clone();
    let other = dispatch(
        &h,
        "task",
        json!({"root":t.root,"name":"Terrain","provider":"Claude Code"}),
    )?;
    let keys = [id.as_str(), s(&other)];
    for key in keys {
        dispatch(&h, "send", json!({"id":key,"text":"Build"}))?;
    }
    let mut count = 0;
    for _ in 0..300 {
        thread::sleep(Duration::from_millis(20));
        let mut done = true;
        for key in keys {
            let t = h.lock().unwrap().task(key)?.clone();
            if t.status != "ready" {
                done = false;
            }
            if matches!(t.status.as_str(), "error" | "offline") {
                bail!("{}", dispatch(&h, "history", json!({"id":key}))?)
            }
            if let Some(req) = t.pending.first() {
                count += 1;
                let a = if t.status == "approval" {
                    json!(false)
                } else {
                    json!(["Pixel"])
                };
                dispatch(&h, "answer", json!({"id":key,"key":req,"answer":a}))?;
            }
        }
        if done {
            assert_eq!(count, 3);
            return Ok(());
        }
    }
    bail!("Provider timeout")
}

#[test]
fn conflicting_tasks_preserve_work() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let first = h.lock().unwrap().task(&id)?.clone();
    let second_id = dispatch(
        &h,
        "task",
        json!({"root":first.root,"name":"Hill","provider":"Codex"}),
    )?;
    let second = h.lock().unwrap().task(s(&second_id))?.clone();
    for t in [&first, &second] {
        fs::write(t.path.join("shared.txt"), &t.name)?;
        let review = dispatch(&h, "review", json!({"id":t.id}))?;
        let res = dispatch(&h, "merge", json!({"id":t.id,"tree":review["tree"]}));
        if t.id == first.id {
            res?;
        } else {
            assert!(res.is_err());
        }
    }
    assert_eq!(
        fs::read_to_string(first.root.join("shared.txt"))?,
        first.name
    );
    assert_eq!(
        fs::read_to_string(second.path.join("shared.txt"))?,
        second.name
    );
    assert!(project::git(&first.root, &["status", "--porcelain"])?.is_empty());
    Ok(())
}
#[test]
fn mcp_board_and_feedback() -> Result<()> {
    let (dir, _rt, h, id) = setup()?;
    let socket = dir.path().join("mcp.sock");
    h.lock().unwrap().runs.insert(id.clone(), 42);
    bridge::serve(h.clone(), id.clone(), 42, UnixListener::bind(&socket)?)?;
    let call = move |name: &str, args: V| -> Result<V> {
        let mut c = UnixStream::connect(&socket)?;
        c.set_read_timeout(Some(Duration::from_secs(3)))?;
        writeln!(
            c,
            "{}",
            json!({"method":"tools/call","id":1,"params":{"name":name,"arguments":args}})
        )?;
        let mut line = String::new();
        BufReader::new(c).read_line(&mut line)?;
        let reply: V = serde_json::from_str(&line)?;
        Ok(serde_json::from_str(s(
            &reply["result"]["content"][0]["text"]
        ))?)
    };
    let note = call("add_note", json!({"text":"Reference"}))?;
    assert_eq!(note["text"], "Reference");
    assert!(dispatch(&h, "board", json!({"id":id,"revision":1,"items":[]})).is_err());
    let root = h.lock().unwrap().task(&id)?.root.clone();
    let ids = |h: &Shared| -> Vec<V> {
        let x = h.lock().unwrap();
        x.data.boards[&root]
            .items
            .iter()
            .map(|i| i["id"].clone())
            .collect()
    };
    let before = ids(&h);
    // One unknown id rejects the whole request.
    let partial = json!({"objectIds":[note["id"],"missing"]});
    assert!(call("delete_objects", partial).is_err());
    assert_eq!(ids(&h), before);
    call("delete_objects", json!({"objectIds":[note["id"]]}))?;
    assert_eq!(ids(&h).len(), before.len() - 1);
    assert!(!ids(&h).contains(&note["id"]));
    let th = thread::spawn(move || call("ask_user", json!({"questions":[{"prompt":"Mood?"}]})));
    for _ in 0..80 {
        let t = h.lock().unwrap().task(&id)?.clone();
        if let Some(key) = t.pending.first() {
            dispatch(&h, "answer", json!({"id":id,"key":key,"answer":["Eerie"]}))?;
            break;
        }
        thread::sleep(Duration::from_millis(20))
    }
    assert_eq!(th.join().unwrap()?, json!(["Eerie"]));
    h.lock().unwrap().runs.remove(&id);
    Ok(())
}

#[test]
fn scene_review_includes_cache_and_image_cases() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let t = h.lock().unwrap().task(&id)?.clone();
    fs::create_dir_all(t.path.join(".godot"))?;
    fs::write(t.path.join(".godot/cache"), "ignored")?;
    fs::write(
        t.path.join("main.tscn"),
        "[gd_scene format=3]\n[node name=\"New\" type=\"Node2D\"]",
    )?;
    fs::write(
        t.path.join("hero.png"),
        include_bytes!("../icons/32x32.png"),
    )?;
    let r = dispatch(&h, "review", json!({"id":id}))?;
    assert_eq!(r["entries"].as_array().unwrap().len(), 2);
    let compare =
        |name: &str| dispatch(&h, "review", json!({"id":id,"tree":r["tree"],"file":name}));
    let pair = compare("main.tscn")?;
    assert!(s(&pair["before"]).contains("Main"));
    assert!(s(&pair["after"]).contains("New"));
    let image = compare("hero.png")?;
    assert!(image["before"].is_null() && s(&image["after"]).starts_with("data:image/png;base64,"));
    fs::write(t.path.join("main.tscn"), "changed")?;
    assert!(compare("main.tscn").is_err());
    Ok(())
}

#[test]
fn debugger_cleanup_preserves_user_autoloads() {
    let raw=format!("[application]\n\n[autoload]\n\n{}\nGameplay=\"*res://game.gd\"\n\n[editor_plugins]\n\nenabled=PackedStringArray(\"{}\", \"res://other.cfg\")\n",live::AUTOLOAD,live::PLUGIN);
    let clean = live::strip(&raw);
    assert!(clean.contains("[autoload]\n\nGameplay="));
    assert!(clean.contains("PackedStringArray(\"res://other.cfg\")"));
    assert!(!clean.contains("openderg_bridge"));
}

// The test harness has no --mcp entrypoint. Use a real OpenDerg executable
// when testing installed CLIs, keeping credentials out of the entire process tree.
pub(super) fn provider_command(claude: bool, a: &V, mut mcp: V) -> Result<(Command, V)> {
    let Some(port) = a["fixturePort"].as_u64() else {
        let mut cmd = Command::new("python3");
        cmd.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/provider.py"));
        return Ok((cmd, mcp));
    };
    let root = Path::new(s(&a["fixtureHome"]));
    let url = format!("http://127.0.0.1:{port}");
    let mut cmd = Command::new(if claude { "claude" } else { "codex" });
    cmd.env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap())
        .env("LANG", "C.UTF-8")
        .env("HOME", root)
        .env("XDG_CONFIG_HOME", root)
        .env("CLAUDE_CONFIG_DIR", root)
        .env("CODEX_HOME", root)
        .env("ANTHROPIC_BASE_URL", &url)
        .env("ANTHROPIC_API_KEY", "fixture")
        .env("OPENAI_API_KEY", "fixture")
        .env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
        .env("HTTP_PROXY", "http://127.0.0.1:1")
        .env("HTTPS_PROXY", "http://127.0.0.1:1")
        .env("NO_PROXY", "127.0.0.1,localhost");
    if let Some(lib) = std::env::var_os("LD_LIBRARY_PATH") {
        cmd.env("LD_LIBRARY_PATH", lib);
    }
    if !claude {
        fs::write(
            root.join("config.toml"),
            format!(
                r#"model_provider="fixture"
model="gpt-5"
[model_providers.fixture]
name="Fixture"
base_url="{url}/v1"
wire_api="responses"
supports_websockets=false
"#
            ),
        )?;
    }
    mcp["command"] = json!(Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("target/release/openderg")
        .canonicalize()?);
    Ok((cmd, mcp))
}

#[test]
#[ignore = "requires both installed CLIs and a release build"]
fn installed_adapters() -> Result<()> {
    let (dir, _rt, h, id) = setup()?;
    let t = h.lock().unwrap().task(&id)?.clone();
    let other = dispatch(
        &h,
        "task",
        json!({"root":t.root,"name":"Terrain","provider":"Claude Code"}),
    )?;
    let keys = [id.as_str(), s(&other)];
    let mut server = Command::new("python3")
        .args([
            concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/cli_smoke.py"),
            "--server",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let mut line = String::new();
    BufReader::new(server.stdout.take().unwrap()).read_line(&mut line)?;
    let port = line.trim().parse::<u16>()?;
    let mut answered = vec![];
    let result = (|| -> Result<()> {
        for key in keys {
            let home = dir.path().join(key);
            fs::create_dir(&home)?;
            dispatch(
                &h,
                "send",
                json!({"id":key,"text":"Ask for a style.","fixturePort":port,"fixtureHome":home}),
            )?;
        }
        for _ in 0..750 {
            thread::sleep(Duration::from_millis(40));
            let mut done = true;
            for key in keys {
                let t = h.lock().unwrap().task(key)?.clone();
                if matches!(t.status.as_str(), "error" | "offline") {
                    bail!(
                        "{} {}",
                        t.provider,
                        dispatch(&h, "history", json!({"id":key}))?
                    );
                }
                if let Some(req) = t.pending.first() {
                    let q = h.lock().unwrap().get(req)?;
                    ensure!(
                        q["questions"][0]["prompt"] == "Style?",
                        "Unexpected request: {q}"
                    );
                    dispatch(&h, "answer", json!({"id":key,"key":req,"answer":["Pixel"]}))?;
                    answered.push(key);
                }
                if t.status != "ready" {
                    done = false;
                }
            }
            if done {
                for key in keys {
                    let msgs = dispatch(&h, "history", json!({"id":key}))?;
                    ensure!(
                        answered.contains(&key)
                            && msgs
                                .as_array()
                                .unwrap()
                                .iter()
                                .any(|m| m["kind"] == "agent" && m["text"] == "OpenDerg fixture"),
                        "Missing question or reply: {msgs}"
                    );
                }
                return Ok(());
            }
        }
        for key in keys {
            eprintln!("{}", dispatch(&h, "history", json!({"id":key}))?);
        }
        bail!("Adapter test timeout")
    })();
    for key in keys {
        let _ = dispatch(&h, "stop", json!({"id":key}));
    }
    drop(server.stdin.take());
    server.wait()?;
    result
}

#[test]
fn provider_models_and_limits() {
    let c = options::claude(
        &json!({"models":[{"value":"default","displayName":"Default","supportedEffortLevels":["low"],"supportsAutoMode":true},{"value":"old","displayName":"Old"}]}),
        &json!({"rate_limits":{"five_hour":{"utilization":42,"resets_at":"2026-12-29T17:50:00+00:00"},"seven_day":null}}),
    );
    assert_eq!(c["models"][0]["id"], "");
    assert_eq!(c["models"][1]["efforts"], json!([]));
    assert_eq!(c["usage"]["fiveHour"]["left"], 58.0);
    assert!(c["usage"]["weekly"].is_null());
    let x = options::codex(
        &json!({"data":[{"model":"a","displayName":"A","supportedReasoningEfforts":[{"reasoningEffort":"low"}]},{"model":"b","displayName":"B","isDefault":true},{"model":"c","hidden":true}]}),
        &json!({"rateLimits":{"primary":{"usedPercent":100,"windowDurationMins":300,"resetsAt":1},"secondary":{"usedPercent":16,"windowDurationMins":10080}}}),
    );
    assert_eq!(x["models"].as_array().unwrap().len(), 3);
    assert_eq!(x["models"][0]["name"], "Default (B)");
    assert_eq!(x["usage"]["fiveHour"], json!({"left":0.0,"resetsAt":1000}));
    assert_eq!(x["usage"]["weekly"]["left"], 84.0);
}

#[test]
fn task_agent_settings() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let mut change = json!({"id":id,"mode":"plan","model":"m","effort":"high"});
    dispatch(&h, "configure", change.clone())?;
    let t = h.lock().unwrap().task(&id)?.clone();
    assert_eq!(
        (t.mode, t.model, t.effort),
        ("plan".into(), "m".into(), "high".into())
    );
    change["mode"] = json!("bypassPermissions");
    assert!(dispatch(&h, "configure", change.clone()).is_err());
    change["mode"] = json!("auto");
    h.lock().unwrap().runs.insert(id.clone(), 0);
    assert!(dispatch(&h, "configure", change).is_err());
    Ok(())
}

/// Reads the signed-in accounts, without sending a prompt.
#[test]
#[ignore = "requires both installed CLIs and signed-in accounts"]
fn real_options() -> Result<()> {
    let dir = tempfile::tempdir()?;
    for provider in ["Claude Code", "Codex"] {
        let v = options::read(dir.path(), provider)?;
        let models = v["models"].as_array().unwrap();
        eprintln!("{provider}: {} models, usage {}", models.len(), v["usage"]);
        assert!(!models.is_empty());
    }
    Ok(())
}

#[test]
fn agent_files_reach_the_canvas() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let t = h.lock().unwrap().task(&id)?.clone();
    fs::write(t.path.join("old.gd"), "extends Node")?;
    artifacts::begin(&h, &t);
    fs::create_dir(t.path.join("artifacts"))?;
    fs::write(t.path.join("artifacts/menu page.html"), "<h1>Menu</h1>")?;
    fs::write(t.path.join("icon.png"), b"\x89PNG\r\n\x1a\n")?;
    fs::write(t.path.join("icon.png.import"), "cache")?;
    artifacts::publish(&h, &id)?;
    let cards = |h: &Shared| -> Vec<V> {
        let x = h.lock().unwrap();
        let items = &x.data.boards[&t.root].items;
        items
            .iter()
            .filter(|i| i["file"].is_string())
            .cloned()
            .collect()
    };
    let first = cards(&h);
    assert_eq!(
        first.len(),
        2,
        "earlier and cache files are left out: {first:?}"
    );
    assert_eq!(first[0]["type"], "file");
    assert_eq!(first[1]["type"], "image");
    // A later pass updates in place and drops deleted files.
    fs::write(t.path.join("icon.png"), b"\x89PNG\r\n\x1a\nmore")?;
    fs::remove_file(t.path.join("artifacts/menu page.html"))?;
    artifacts::publish(&h, &id)?;
    let second = cards(&h);
    assert_eq!(second.len(), 1);
    assert_eq!(second[0]["id"], first[1]["id"]);
    assert_ne!(second[0]["asset"], first[1]["asset"]);

    fs::write(t.path.join("a b.html"), "ok")?;
    let (mime, body) = artifacts::resource(&h, &format!("/{id}/a%20b.html"))?;
    assert!(mime.starts_with("text/html"));
    assert_eq!(body, b"ok");
    std::os::unix::fs::symlink("/etc/hostname", t.path.join("out.html"))?;
    for escape in ["out.html", "../../studio.sqlite", "..%2F..%2Fstudio.sqlite"] {
        assert!(artifacts::resource(&h, &format!("/{id}/{escape}")).is_err());
    }
    Ok(())
}

/// Wait for every queued turn of a task to finish, answering the mock provider.
fn settle(h: &Shared, id: &str) -> Result<()> {
    for _ in 0..400 {
        thread::sleep(Duration::from_millis(20));
        let t = h.lock().unwrap().task(id)?.clone();
        if let Some(key) = t.pending.first() {
            let m = h.lock().unwrap().get(key)?;
            let answer = if m["kind"] == "approval" {
                json!(false)
            } else {
                json!(["Pixel"])
            };
            let _ = dispatch(h, "answer", json!({"id":id,"key":key,"answer":answer}));
        } else if t.queue.is_none()
            && t.followups.is_empty()
            && !h.lock().unwrap().runs.contains_key(id)
        {
            return Ok(());
        }
    }
    bail!("Turns did not finish")
}

#[test]
fn queued_messages_run_in_order() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    for text in ["first", "second", "third"] {
        dispatch(&h, "send", json!({"id":id,"text":text}))?;
    }
    assert_eq!(h.lock().unwrap().task(&id)?.followups.len(), 2);
    settle(&h, &id)?;
    let history = dispatch(&h, "history", json!({"id":id}))?;
    let sent: Vec<&V> = history
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["kind"] == "user")
        .collect();
    let texts: Vec<_> = sent.iter().map(|m| s(&m["text"])).collect();
    assert_eq!(texts, ["first", "second", "third"]);
    assert!(sent.iter().all(|m| m["checkpoint"].is_string()));
    dispatch(&h, "send", json!({"id":id,"text":"a"}))?;
    dispatch(&h, "send", json!({"id":id,"text":"b"}))?;
    // Stop is refused for the instant before the agent process exists.
    for attempt in 0.. {
        match dispatch(&h, "stop", json!({"id":id})) {
            Ok(_) => break,
            Err(_) if attempt < 100 => thread::sleep(Duration::from_millis(10)),
            Err(e) => return Err(e),
        }
    }
    assert!(h.lock().unwrap().task(&id)?.followups.is_empty());
    Ok(())
}

#[test]
fn restore_rolls_files_back() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let t = h.lock().unwrap().task(&id)?.clone();
    fs::write(t.path.join("keep.gd"), "one")?;
    fs::write(t.path.join("gone later.gd"), "here")?;
    fs::write(t.path.join(".gitignore"), "local.cfg\n")?;
    let message = h
        .lock()
        .unwrap()
        .msg(&id, json!({"kind":"user","text":"go"}))?;
    checkpoint::save(&h, &t, &message)?;
    fs::write(t.path.join("keep.gd"), "two")?;
    fs::remove_file(t.path.join("gone later.gd"))?;
    fs::create_dir_all(t.path.join("new/deep"))?;
    fs::write(t.path.join("new/deep/added.gd"), "x")?;
    fs::write(t.path.join("local.cfg"), "mine")?;

    h.lock().unwrap().runs.insert(id.clone(), 0);
    let args = json!({"id":id,"message":message});
    assert!(dispatch(&h, "restore", args.clone()).is_err());
    h.lock().unwrap().runs.remove(&id);
    dispatch(&h, "restore", args)?;
    assert_eq!(fs::read_to_string(t.path.join("keep.gd"))?, "one");
    assert_eq!(fs::read_to_string(t.path.join("gone later.gd"))?, "here");
    assert!(!t.path.join("new").exists());
    assert_eq!(fs::read_to_string(t.path.join("local.cfg"))?, "mine");
    let kept = format!("refs/openderg/{id}/before-restore:new/deep/added.gd");
    assert_eq!(project::git(&t.path, &["show", &kept])?, "x");
    assert!(dispatch(&h, "restore", json!({"id":id,"message":"unknown"})).is_err());
    Ok(())
}

#[test]
fn rename_forget_and_bring_back() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let root = h.lock().unwrap().task(&id)?.root.clone();
    dispatch(&h, "rename", json!({"id":id,"name":"Rocks"}))?;
    assert!(dispatch(&h, "rename", json!({"id":id,"name":" "})).is_err());
    assert_eq!(
        h.lock().unwrap().data.boards[&root].items[0]["text"],
        "Rocks"
    );
    h.lock().unwrap().runs.insert(id.clone(), 0);
    assert!(dispatch(&h, "forget", json!({"root":root})).is_err());
    h.lock().unwrap().runs.clear();
    dispatch(&h, "forget", json!({"root":root}))?;
    assert!(h.lock().unwrap().data.projects.is_empty());
    assert!(root.join("project.godot").is_file());
    {
        let mut x = h.lock().unwrap();
        let board = x.data.boards.get_mut(&root).unwrap();
        let item = board.items.remove(0);
        board.removed.push(item);
    }
    dispatch(&h, "unremove", json!({"id":id}))?;
    let x = h.lock().unwrap();
    assert_eq!(x.data.boards[&root].items.len(), 1);
    assert!(x.data.boards[&root].removed.is_empty());
    Ok(())
}

#[test]
fn brief_is_given_once_and_after_edits() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let root = h.lock().unwrap().task(&id)?.root.clone();
    dispatch(&h, "brief", json!({"root":root,"text":" Cosy pixel art "}))?;
    dispatch(&h, "send", json!({"id":id,"text":"go"}))?;
    settle(&h, &id)?;
    let x = h.lock().unwrap();
    assert_eq!(x.task(&id)?.briefed, "Cosy pixel art");
    drop(x);
    assert!(dispatch(&h, "brief", json!({"root":"/elsewhere","text":"x"})).is_err());
    fs::write(
        h.lock().unwrap().task(&id)?.path.join("jump.wav"),
        b"RIFFdata",
    )?;
    let sound = dispatch(&h, "read", json!({"id":id,"file":"jump.wav"}))?;
    assert!(s(&sound["audio"]).starts_with("data:audio/wav;base64,"));
    Ok(())
}

#[test]
#[ignore = "needs a Godot with export templates; set OPENDERG_GODOT"]
fn real_build() -> Result<()> {
    let (_dir, _rt, h, id) = setup()?;
    let engine = std::env::var("OPENDERG_GODOT").unwrap_or("godot".into());
    dispatch(&h, "settings", json!({"settings":{"godot":engine}}))?;
    let item = dispatch(&h, "build", json!({"id":id,"target":"linux"}))?;
    let (root, path, dir) = {
        let x = h.lock().unwrap();
        let t = x.task(&id)?;
        (t.root.clone(), t.path.clone(), x.dir.clone())
    };
    let card = h.lock().unwrap().data.boards[&root]
        .items
        .iter()
        .find(|i| i["id"] == item)
        .unwrap()
        .clone();
    let exe = dir.join("builds").join(s(&card["exe"]));
    assert!(exe.is_file());
    assert!(!path.join("export_presets.cfg").exists());
    assert!(!path.join(".godot").exists());
    let run = Command::new(&exe)
        .args(["--headless", "--quit-after", "5"])
        .output()?;
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    dispatch(
        &h,
        "build_action",
        json!({"id":id,"item":item,"action":"delete"}),
    )?;
    assert!(!exe.exists());
    dispatch(&h, "build", json!({"id":id,"target":"windows"}))?;
    Ok(())
}

#[test]
fn skill_lists_are_read_from_both_providers() {
    let claude = options::claude_skills(&json!({"commands":[
        {"name":"compact","description":"Summarise","argumentHint":""},
        {"name":"__internal","description":""}
    ]}));
    assert_eq!(claude.as_array().unwrap().len(), 1);
    let codex = options::codex_skills(&json!({"data":[{"skills":[
        {"name":"pdf","description":"PDFs","enabled":true},
        {"name":"off","description":"","enabled":false}
    ]}]}));
    assert_eq!(codex, json!([{"name":"pdf","description":"PDFs"}]));
}

#[test]
#[ignore = "asks the installed, signed-in CLIs; sends no prompt"]
fn real_skills() -> Result<()> {
    let dir = tempfile::tempdir()?;
    for provider in ["Claude Code", "Codex"] {
        let list = options::skills(dir.path(), provider)?;
        let count = list.as_array().map_or(0, Vec::len);
        eprintln!("{provider}: {count} skills");
        assert!(count > 0);
    }
    Ok(())
}
