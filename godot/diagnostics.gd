extends Logger
var entries: Array = []
var lock := Mutex.new()

func _log_error(function: String, file: String, line: int, code: String, rationale: String, _notify: bool, error_type: int, traces: Array[ScriptBacktrace]) -> void:
	# Prefer the script callsite to the engine function that emitted the error.
	for trace in traces:
		if file.begins_with("res://"):
			break
		for idx in range(trace.get_frame_count()):
			if trace.get_frame_file(idx).begins_with("res://"):
				file = trace.get_frame_file(idx)
				line = trace.get_frame_line(idx)
				function = trace.get_frame_function(idx)
				break
	var entry := {"function":function, "file":file, "line":line, "text":(rationale if rationale else code).left(800), "type":error_type}
	lock.lock()
	entries.append(entry)
	if entries.size() > 32:
		entries.pop_front()
	lock.unlock()

func recent() -> Array:
	lock.lock()
	var result := entries.duplicate()
	lock.unlock()
	return result
