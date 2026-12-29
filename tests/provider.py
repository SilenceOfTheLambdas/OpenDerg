"""Protocol fixture, invoked by the Rust tests only. No model/account calls."""
import json, sys

def read():
    return json.loads(input())

def emit(**message):
    print(json.dumps(message), flush=True)

if "app-server" in sys.argv:
    assert read()["method"] == "initialize"
    emit(id=1, result={})
    assert read()["method"] == "initialized"
    start = read()
    assert start["method"] in ("thread/start", "thread/resume")
    assert start["params"]["config"]["mcp_servers"]["openderg"]["args"][0] == "--mcp"
    emit(id=2, result={"thread": {"id": "coder"}})
    assert read()["method"] == "turn/start"
    emit(id=3, result={})
    emit(method="item/agentMessage/delta", params={"delta":"Ready"})
    emit(method="item/tool/requestUserInput", id=4, params={"questions":[{"question":"Style?","id":"style","options":[{"label":"Pixel"}]}]})
    assert read()["result"]["answers"]["style"]["answers"] == ["Pixel"]
    emit(method="turn/completed",params={"turn":{"status":"completed"}})
else:
    assert read()["type"] == "user"
    emit(type="system",subtype="init",session_id="claude")
    emit(type="control_request",request_id="q",request={"subtype":"can_use_tool","tool_name":"AskUserQuestion","input":{"questions":[{"question":"Style?","options":[{"label":"Pixel"}]}]}})
    assert read()["response"]["response"]["updatedInput"]["answers"]["Style?"] == "Pixel"
    emit(type="control_request",request_id="p",request={"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"echo Hello"}})
    assert read()["response"]["response"]["behavior"] == "deny"
    emit(type="assistant", message={"content":[{"type":"text","text":"Done"}]})
    emit(type="result",is_error=False)
