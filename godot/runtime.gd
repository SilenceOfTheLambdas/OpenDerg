extends Node
# Registered only in the managed worktree. Use Godot's existing debugger connection.
var logger
var registered := false

func _enter_tree() -> void:
	if not EngineDebugger.is_active() or OS.get_environment("OPENDERG_TOKEN").is_empty():
		return
	if EngineDebugger.has_capture("openderg"):
		return
	EngineDebugger.register_message_capture("openderg", _request)
	registered = true
	if ClassDB.class_exists("Logger"):
		logger = load("res://addons/openderg_bridge/diagnostics.gd").new()
		OS.call("add_logger", logger)

func _exit_tree() -> void:
	if registered:
		EngineDebugger.unregister_message_capture("openderg")
	if logger:
		OS.call("remove_logger", logger)

func _request(message: String, data: Array) -> bool:
	if message != "inspect" or data.size() != 2:
		return false
	var root := get_tree().current_scene
	var snapshot := {"fps":Engine.get_frames_per_second(), "nodes":[], "properties":{}, "errors":[]}
	if logger:
		snapshot.errors = logger.recent()
	if root:
		# Bound the work per request, even when a level contains thousands of nodes.
		var pending := [root]
		while not pending.is_empty() and snapshot.nodes.size() < 1000:
			var node: Node = pending.pop_back()
			var path := str(root.get_path_to(node))
			snapshot.nodes.append({"path":path,"name":str(node.name),"type":node.get_class()})
			if path == data[1]:
				snapshot.properties = _properties(node)
			for idx in range(mini(1000 - pending.size(),node.get_child_count()) - 1,-1,-1):
				pending.append(node.get_child(idx))
		snapshot.truncated = snapshot.nodes.size() >= 1000
	EngineDebugger.send_message("openderg:snapshot",[data[0],snapshot])
	return true

func _properties(node: Node) -> Dictionary:
	var props := {}
	for p in node.get_property_list():
		if not p.usage & (PROPERTY_USAGE_STORAGE | PROPERTY_USAGE_SCRIPT_VARIABLE):
			continue
		var value = node.get(p.name)
		match typeof(value):
			TYPE_ARRAY,TYPE_DICTIONARY,TYPE_PACKED_BYTE_ARRAY:
				props[p.name] = "%s (%d)" % [type_string(typeof(value)),value.size()]
			TYPE_OBJECT:
				props[p.name] = value.get_class() if is_instance_valid(value) else "null"
			_:
				props[p.name] = str(value).left(256)
		if props.size() >= 250:
			break
	return props
