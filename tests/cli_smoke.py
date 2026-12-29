"""Run the installed agent CLIs against a loopback-only, scripted streaming endpoint.
Uses disposable homes, dummy keys, a synthetic prompt and no signed-in accounts.
"""
import json
import os
import pathlib
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class Fixture(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length",0)))
        request = json.loads(raw) if raw else {}
        interactions = "--server" in sys.argv
        if "/messages" in self.path:
            usage={"input_tokens":6,"output_tokens":4}
            message=dict(id="msg_test",type="message",model="claude-sonnet-4-5",role="assistant",content=[],usage=usage,stop_reason=None,stop_sequence=None)
            events=[dict(type="message_start",message=message),dict(type="content_block_start",index=0,content_block=dict(type="text",text="")),dict(type="content_block_delta",index=0,delta=dict(type="text_delta",text="OpenDerg fixture")),dict(type="content_block_stop",index=0),dict(type="message_delta",delta=dict(stop_reason="end_turn",stop_sequence=None),usage=usage),dict(type="message_stop")]
        elif "/responses" in self.path:
            msg=dict(type="message",id="msg_test",role="assistant",content=[dict(type="output_text",text="OpenDerg fixture",annotations=[])],status="completed")
            events=[dict(type="response.created",response=dict(id="resp_test",status="in_progress",output=[])),dict(type="response.output_item.added",output_index=0,item={**msg,"content":[],"status":"in_progress"}),dict(type="response.output_text.delta",output_index=0,content_index=0,item_id="msg_test",delta="OpenDerg fixture"),dict(type="response.output_item.done",output_index=0,item=msg),dict(type="response.completed",response=dict(id="resp_test",status="completed",output=[msg],usage=dict(input_tokens=6,output_tokens=4,total_tokens=10)))]
        else:
            self.send_error(404)
            return
        if interactions and "Ask for a style." in str(request):
            if "/messages" in self.path:
                result=[c for msg in request.get("messages",[]) if isinstance(msg.get("content"),list) for c in msg["content"] if isinstance(c,dict) and c.get("type")=="tool_result"]
                if not result:
                    question=dict(question="Style?",header="Style",multiSelect=False,options=[dict(label="Pixel",description="Pixel art"),dict(label="Ink",description="Ink art")])
                    events[1]["content_block"]=dict(type="tool_use",id="toolu_1",name="AskUserQuestion",input={})
                    events[2]["delta"]=dict(type="input_json_delta",partial_json=json.dumps(dict(questions=[question])))
                    events[4]["delta"]["stop_reason"]="tool_use"
                elif "Pixel" not in str(result):
                    raise AssertionError(result)
            else:
                result=[x for x in request.get("input",[]) if x.get("type")=="function_call_output" and x.get("call_id")=="call_1"]
                if not result:
                    tools=[x.get("name","") for x in request.get("tools",[])]
                    if "mcp__openderg" not in tools:
                        raise AssertionError("OpenDerg tools missing: "+str(tools))
                    question=dict(prompt="Style?",options=[dict(label="Pixel"),dict(label="Ink")])
                    call=dict(type="function_call",namespace="mcp__openderg",name="ask_user",arguments=json.dumps(dict(questions=[question])),id="fc_1",call_id="call_1",status="completed")
                    events[1]["item"]={**call,"arguments":"","status":"in_progress"}
                    events[2]=dict(type="response.function_call_arguments.delta",output_index=0,item_id="fc_1",delta=call["arguments"])
                    events[3]["item"]=call
                    events[4]["response"]["output"]=[call]
                elif "Pixel" not in str(result):
                    raise AssertionError(result)
        self.send_response(200)
        self.send_header("Content-Type","text/event-stream")
        self.end_headers()
        for event in events:
            self.wfile.write(("event: "+event["type"]+"\ndata: "+json.dumps(event)+"\n\n").encode())

def run(provider, url, root):
    agent=shutil.which(provider)
    assert agent
    env=dict(PATH=os.environ["PATH"],HOME=str(root),XDG_CONFIG_HOME=str(root),CODEX_HOME=str(root),CLAUDE_CONFIG_DIR=str(root),ANTHROPIC_BASE_URL=url,ANTHROPIC_API_KEY="fixture",OPENAI_API_KEY="fixture",CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1",NO_PROXY="localhost,127.0.0.1",HTTPS_PROXY="http://127.0.0.1:1",HTTP_PROXY="http://127.0.0.1:1",LANG="C.UTF-8")
    codex=provider=="codex"
    if codex:
        (root/"config.toml").write_text(f'''model_provider="fixture"
model="gpt-5"
[model_providers.fixture]
name="Fixture"
base_url="{url}/v1"
wire_api="responses"
supports_websockets=false
''')
        args=[agent,"app-server"]
    else:
        args=[agent,"-p","--verbose","--input-format","stream-json","--output-format","stream-json","--include-partial-messages","--permission-prompt-tool","stdio"]
    proc=subprocess.Popen(args,cwd=root,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,start_new_session=True)
    timer=threading.Timer(30,lambda:os.killpg(proc.pid,signal.SIGKILL))
    timer.start()
    def send(**v):
        proc.stdin.write(json.dumps(v)+"\n");proc.stdin.flush()
    try:
        if codex:
            send(id=1,method="initialize",params=dict(clientInfo=dict(name="openderg",version="0.2.0"),capabilities=dict(experimentalApi=True)))
        else:
            send(type="user",message=dict(role="user",content=[dict(type="text",text="Say OpenDerg fixture")]))
        streamed=False
        for line in proc.stdout:
            v=json.loads(line)
            method=v.get("method","")
            params=v.get("params",{})
            if v.get("error"): raise AssertionError(v["error"])
            if codex and v.get("id")==1:
                send(method="initialized")
                send(id=2,method="thread/start",params=dict(cwd=str(root),sandbox="workspace-write",approvalPolicy="on-request",developerInstructions="Test",ephemeral=True))
            if codex and v.get("id")==2:
                send(id=3,method="turn/start",params=dict(threadId=v["result"]["thread"]["id"],input=[dict(type="text",text="Say OpenDerg fixture")]))
            if method=="item/agentMessage/delta" or v.get("type")=="stream_event":
                streamed |= "OpenDerg fixture" in line
            if method=="turn/completed" or v.get("type")=="result":
                assert streamed and not v.get("is_error") and (not codex or params["turn"]["status"]=="completed"),line[:500]
                print(provider,"streamed and completed")
                return
        raise AssertionError(provider+" exited before completing")
    finally:
        timer.cancel()
        if proc.poll() is None:os.killpg(proc.pid,signal.SIGTERM)
        proc.wait()

if __name__=="__main__":
    server=ThreadingHTTPServer(("127.0.0.1",0),Fixture)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    if "--server" in sys.argv:
        print(server.server_port,flush=True)
        sys.stdin.read()
        sys.exit(0)
    for cli in ("codex","claude"):
        with tempfile.TemporaryDirectory() as folder:
            run(cli,"http://127.0.0.1:"+str(server.server_port),pathlib.Path(folder))
