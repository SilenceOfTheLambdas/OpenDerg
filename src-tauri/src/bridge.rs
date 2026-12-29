use super::*;
pub fn proxy() -> Result<()> {
    let path = std::env::args().nth(2).context("Missing session socket")?;
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        let mut conn = UnixStream::connect(&path)?;
        writeln!(conn, "{line}")?;
        let mut r = String::new();
        BufReader::new(conn).read_line(&mut r)?;
        if !r.trim().is_empty() {
            println!("{}", r.trim())
        }
    }
    Ok(())
}
pub fn serve(h: Shared, id: String, pid: i32, listener: UnixListener) -> Result<()> {
    listener.set_nonblocking(true)?;
    thread::spawn(move || {
        while h.lock().unwrap().runs.get(&id) == Some(&pid) {
            let Ok((mut conn, _)) = listener.accept() else {
                thread::sleep(Duration::from_millis(40));
                continue;
            };
            let h = h.clone();
            let id = id.clone();
            thread::spawn(move || -> Result<()> {
                let mut line = String::new();
                conn.set_read_timeout(Some(Duration::from_secs(5)))?;
                BufReader::new(&conn).read_line(&mut line)?;
                let v: V = serde_json::from_str(&line)?;
                if v["id"].is_null() {
                    return Ok(());
                }
                ensure!(
                    h.lock().unwrap().runs.get(&id) == Some(&pid),
                    "Expired session"
                );
                let result = match s(&v["method"]) {
                    "initialize" => {
                        json!({"protocolVersion":v["params"]["protocolVersion"],"capabilities":{"tools":{}},"serverInfo":{"name":"openderg","version":env!("CARGO_PKG_VERSION")}})
                    }
                    "tools/list" => json!({"tools":catalog()}),
                    "ping" => json!({}),
                    "tools/call" => {
                        let p = &v["params"];
                        let r = call(&h, &id, s(&p["name"]), p["arguments"].clone());
                        match r {
                            Ok(value) if value["image"].is_string() => {
                                json!({"content":[{"type":"image","mimeType":"image/png","data":value["image"]}]})
                            }
                            Ok(value) => {
                                json!({"content":[{"type":"text","text":value.to_string()}]})
                            }
                            Err(e) => {
                                json!({"isError":true,"content":[{"type":"text","text":e.to_string()}]})
                            }
                        }
                    }
                    _ => json!({}),
                };
                writeln!(
                    conn,
                    "{}",
                    json!({"jsonrpc":"2.0","id":v["id"],"result":result})
                )?;
                Ok(())
            });
        }
    });
    Ok(())
}
fn catalog() -> Vec<V> {
    let mut list = vec![];
    for (name,desc,fields) in [
 ("ask_user","Ask structured questions. Each has prompt, multiple (bool) and options [{label, description, recommended, objectId (optional board image)}].","questions:a"),
 ("present_choices","Ask for a choice of canvas designs, same schema as ask_user.","questions:a"),
 ("request_feedback","Ask for freeform feedback.","prompt"),
 ("add_image","Add a project-relative image to the board.","file text x:n y:n w:n h:n"),
 ("add_note","Post a sticky note.","text x:n y:n"),("create_frame","Create a canvas frame.","text x:n y:n w:n h:n"),
 ("get_selection","Read board selection, or all objects when all is true.","all:b"),
 ("update_object","Update canvas position, size or text at the current board revision.","objectId revision:n text x:n y:n w:n h:n"),
 ("delete_objects","Remove items from the canvas by id (ids come from get_selection with all true). Files in the worktree are not touched.","objectIds:l"),
 ("inspect_runtime","Read running scene nodes, selected relative node properties, FPS and recent diagnostics.","path"),
 ("state","Read debugger state and unsaved scenes.",""),("get_scene_tree","Inspect the open scene.",""),("inspect_node","Read stored node properties, relative to scene root.","path"),
 ("set_property","Set a node property using a JSON scalar or vector array.","path property value:v"),
 ("create_node","Create a node under path.","path class name"),("remove_node","Remove a node.","path"),
 ("rename_node","Rename a node.","path name"),("move_node","Move node under parent.","path parent"),
 ("attach_script","Attach a res:// script file.","path file"),("open_scene","Open res:// scene.","file"),
 ("save_scene","Save the open scene.",""),("play","Run main or current scene.","current:b"),("stop","Stop game.",""),
 ("get_errors","Read recent editor and runtime diagnostics.",""),("screenshot","Capture private screen.",""),
 ("list_windows","List private windows.",""),("capture_window","Capture private window by numeric XID.","window:n"),
 ("click","Click private desktop coordinates.","x:n y:n"),("type","Type text into private desktop.","text"),("key","Press a key combination.","key")
 ]{
 let mut props=json!({});for f in fields.split_whitespace(){let(k,t)=f.split_once(':').unwrap_or((f,"s"));props[k]=match t{"a"=>json!({"type":"array","items":{"type":"object","properties":{"prompt":{"type":"string"},"multiple":{"type":"boolean"},"options":{"type":"array","items":{"type":"object","properties":{"label":{"type":"string"},"description":{"type":"string"},"objectId":{"type":"string"},"recommended":{"type":"boolean"}}}}},"required":["prompt"]}}),"n"=>json!({"type":"number"}),"b"=>json!({"type":"boolean"}),"l"=>json!({"type":"array","items":{"type":"string"}}),"v"=>json!({}),_=>json!({"type":"string"})};}
 list.push(json!({"name":name,"description":desc,"inputSchema":{"type":"object","properties":props}}));
 }
    list
}
fn call(h: &Shared, id: &str, name: &str, mut a: V) -> Result<V> {
    ensure!(catalog().iter().any(|v| v["name"] == name), "Unknown tool");
    if matches!(name, "ask_user" | "present_choices" | "request_feedback") {
        let mut qs = if name == "request_feedback" {
            vec![json!({"prompt":a["prompt"]})]
        } else {
            serde_json::from_value::<Vec<V>>(a["questions"].clone())?
        };
        ensure!(!qs.is_empty(), "Questions required");
        {
            let x = h.lock().unwrap();
            let board = &x.data.boards[&x.task(id)?.root];
            for q in &mut qs {
                ensure!(!s(&q["prompt"]).is_empty(), "Missing question prompt");
                for option in q["options"].as_array_mut().into_iter().flatten() {
                    ensure!(!s(&option["label"]).is_empty(), "Missing label");
                    if let Some(item) = board
                        .items
                        .iter()
                        .find(|item| item["id"] == option["objectId"])
                    {
                        option["asset"] = item["asset"].clone()
                    } else if let Some(map) = option.as_object_mut() {
                        map.remove("asset");
                    }
                }
            }
        }
        return Ok(agent::request(h, id, json!({"kind":"question","questions":qs}))?.recv()?);
    }
    if matches!(
        name,
        "add_image"
            | "add_note"
            | "create_frame"
            | "get_selection"
            | "update_object"
            | "delete_objects"
    ) {
        let mut x = h.lock().unwrap();
        let t = x.task(id)?.clone();
        ensure!(
            !matches!(t.status.as_str(), "control" | "stopping"),
            "Paused"
        );
        let mut item = json!({"id":uid(),"task":id,"type":match name{"add_image"=>"image","create_frame"=>"frame",_=>"note"},"x":100,"y":120,"w":240,"h":160,"text":s(&a["text"])});
        if name == "add_image" {
            let path = project::file(&t.path, s(&a["file"]))?;
            item["asset"] = json!(project::put(&x, &fs::read(path)?)?)
        }
        let b = x.data.boards.entry(t.root).or_default();
        if name == "delete_objects" {
            let ids: Vec<String> = serde_json::from_value(a["objectIds"].clone())?;
            ensure!(!ids.is_empty(), "Name at least one object");
            // All or nothing, so a stale id does not leave a partial cleanup.
            for key in &ids {
                ensure!(
                    b.items.iter().any(|i| i["id"] == key.as_str()),
                    "Unknown object {key}"
                );
            }
            let (gone, kept): (Vec<V>, Vec<V>) = std::mem::take(&mut b.items)
                .into_iter()
                .partition(|i| ids.iter().any(|key| i["id"] == key.as_str()));
            b.items = kept;
            b.removed.extend(gone);
            let excess = b.removed.len().saturating_sub(100);
            b.removed.drain(..excess);
            b.selection.retain(|key| !ids.contains(key));
            b.revision += 1;
            x.save()?;
            return Ok(json!({"deleted":ids}));
        }
        if name == "get_selection" {
            return Ok(
                json!({"revision":b.revision,"items":b.items.iter().filter(|i|a["all"]==true||b.selection.iter().any(|k|i["id"]==*k)).collect::<Vec<_>>()}),
            );
        }
        if let Some(frame) = b
            .items
            .iter()
            .find(|f| f["type"] == "frame" && f["task"] == id)
        {
            item["x"] = json!(frame["x"].as_f64().unwrap_or(0.) + 20.);
            item["y"] = json!(frame["y"].as_f64().unwrap_or(0.) + 20.);
        }
        let it = if name == "update_object" {
            ensure!(a["revision"] == b.revision, "Refresh board");
            b.items
                .iter_mut()
                .find(|i| i["id"] == a["objectId"])
                .context("Unknown object")?
        } else {
            b.items.push(item);
            b.items.last_mut().unwrap()
        };
        for k in ["x", "y", "w", "h", "text"] {
            if (k == "text" && a[k].is_string()) || (k != "text" && a[k].is_number()) {
                it[k] = a[k].clone()
            }
        }
        let result = it.clone();
        b.revision += 1;
        x.save()?;
        return Ok(result);
    }
    let start = {
        let x = h.lock().unwrap();
        !x.displays.contains_key(id)
            && x.runs.contains_key(id)
            && !matches!(x.task(id)?.status.as_str(), "control" | "stopping")
    };
    if start {
        live::launch(h, id, &json!({}))?;
        for _ in 0..100 {
            if live::call(h, id, &json!({"action":"state","agent":true})).is_ok() {
                break;
            }
            thread::sleep(Duration::from_millis(180));
        }
    }
    if !a.is_object() {
        a = json!({});
    }
    a["action"] = json!(name);
    a["agent"] = json!(true);
    live::call(h, id, &a)
}
