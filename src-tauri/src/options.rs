//! Models and plan usage, as reported by each installed CLI. Nothing here sends
//! a prompt, so it starts no billable turn.
use super::*;

pub fn read(dir: &Path, provider: &str) -> Result<V> {
    if provider == "Claude Code" {
        let replies = talk(
            dir,
            "claude",
            &[
                "-p",
                "--verbose",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--strict-mcp-config",
                "--no-session-persistence",
            ],
            &[
                json!({"type":"control_request","request_id":"models","request":{"subtype":"initialize"}}),
                json!({"type":"control_request","request_id":"usage","request":{"subtype":"get_usage"}}),
            ],
            |v| v["response"]["request_id"].as_str().map(str::to_owned),
        )?;
        Ok(claude(
            &replies["models"]["response"]["response"],
            &replies["usage"]["response"]["response"],
        ))
    } else {
        let replies = talk(
            dir,
            "codex",
            &["app-server"],
            &[
                json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"openderg","version":env!("CARGO_PKG_VERSION")},"capabilities":{"experimentalApi":true}}}),
                json!({"method":"initialized"}),
                json!({"id":2,"method":"model/list","params":{}}),
                json!({"id":3,"method":"account/rateLimits/read"}),
            ],
            |v| match v["id"].as_i64() {
                Some(2) => Some("models".into()),
                Some(3) => Some("usage".into()),
                _ => None,
            },
        )?;
        Ok(codex(
            &replies["models"]["result"],
            &replies["usage"]["result"],
        ))
    }
}

/// Write the requests, then collect the "models" and "usage" replies.
fn talk(
    dir: &Path,
    program: &str,
    args: &[&str],
    requests: &[V],
    name: impl Fn(&V) -> Option<String>,
) -> Result<HashMap<String, V>> {
    let mut child = Command::new(program)
        .args(args)
        .current_dir(dir)
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .with_context(|| format!("Cannot run {program}"))?;
    let pid = child.id() as i32;
    let (tx, rx) = mpsc::channel();
    let out = child.stdout.take().unwrap();
    thread::spawn(move || {
        for line in BufReader::new(out)
            .lines()
            .map_while(std::result::Result::ok)
        {
            if let Ok(v) = serde_json::from_str::<V>(&line) {
                if tx.send(v).is_err() {
                    break;
                }
            }
        }
    });
    let mut input = child.stdin.take().unwrap();
    let written = requests
        .iter()
        .try_for_each(|request| writeln!(input, "{request}"));
    let mut replies = HashMap::new();
    let deadline = std::time::Instant::now() + Duration::from_secs(25);
    while replies.len() < 2 {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        let Ok(v) = rx.recv_timeout(left) else { break };
        if let Some(key) = name(&v) {
            replies.insert(key, v);
        }
    }
    unsafe {
        libc::kill(-pid, libc::SIGKILL);
    }
    let _ = child.wait();
    written?;
    ensure!(
        replies.contains_key("models"),
        "{program} did not list its models"
    );
    replies.entry("usage".into()).or_default();
    Ok(replies)
}

fn window(used: &V, resets: V) -> V {
    match used.as_f64() {
        Some(used) => json!({"left":(100. - used).clamp(0., 100.).round(),"resetsAt":resets}),
        None => V::Null,
    }
}

pub(super) fn claude(init: &V, usage: &V) -> V {
    let models: Vec<V> = init["models"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|m| {
            json!({
                // "default" means: pass no --model flag.
                "id": if m["value"] == "default" { "" } else { s(&m["value"]) },
                "name": m["displayName"],
                "efforts": m["supportedEffortLevels"].as_array().cloned().unwrap_or_default(),
                "auto": m["supportsAutoMode"] == true,
            })
        })
        .collect();
    let limit = |key: &str| {
        let l = &usage["rate_limits"][key];
        window(&l["utilization"], l["resets_at"].clone())
    };
    json!({"models":models,"usage":{"fiveHour":limit("five_hour"),"weekly":limit("seven_day")}})
}

pub(super) fn codex(list: &V, usage: &V) -> V {
    let mut models: Vec<V> = vec![];
    for m in list["data"].as_array().into_iter().flatten() {
        if m["hidden"] == true {
            continue;
        }
        let efforts: Vec<&str> = m["supportedReasoningEfforts"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|e| s(&e["reasoningEffort"]))
            .collect();
        let entry = json!({"id":m["model"],"name":m["displayName"],"efforts":efforts,"auto":true});
        if m["isDefault"] == true {
            let mut default = entry.clone();
            default["id"] = json!("");
            default["name"] = json!(format!("Default ({})", s(&m["displayName"])));
            models.insert(0, default);
        }
        models.push(entry);
    }
    // Windows are identified by length, since either slot may be empty.
    let limit = |minutes: i64| {
        ["primary", "secondary"]
            .iter()
            .map(|slot| &usage["rateLimits"][slot])
            .find(|w| w["windowDurationMins"] == minutes)
            .map_or(V::Null, |w| {
                window(
                    &w["usedPercent"],
                    json!(w["resetsAt"].as_i64().map(|secs| secs * 1000)),
                )
            })
    };
    json!({"models":models,"usage":{"fiveHour":limit(300),"weekly":limit(10080)}})
}
