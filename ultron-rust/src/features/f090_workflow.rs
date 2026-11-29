//! F090 Agentic workflows: a task-aware team of agents with a model selectable
//! per task (planning, coding, review, research, docs, tests, photos).
//!
//! Task→model assignments and saved workflows live in `~/.ultron/workflow.json`
//! under the same `taskModels` / `workflows` keys the JavaScript build uses, so
//! a pipeline configured in either build carries over.

use crate::state::SharedState;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

struct TaskSpec {
    id: &'static str,
    label: &'static str,
    description: &'static str,
    agent: &'static str,
    tools: &'static [&'static str],
    prompt: &'static str,
    vision: bool,
}

const TASKS: &[TaskSpec] = &[
    TaskSpec {
        id: "planning",
        label: "Planning",
        description: "Breaks the request into an ordered plan.",
        agent: "plan",
        tools: &["read", "glob", "grep", "todo"],
        prompt: "Produce a short, ordered implementation plan. List risks and files to touch. Do not edit anything.",
        vision: false,
    },
    TaskSpec {
        id: "research",
        label: "Research",
        description: "Gathers facts from the codebase and the web.",
        agent: "explore",
        tools: &["read", "glob", "grep", "webfetch", "websearch"],
        prompt: "Gather the facts needed for this task. Cite the files and findings that matter. Do not edit anything.",
        vision: false,
    },
    TaskSpec {
        id: "coding",
        label: "Coding",
        description: "Writes the change and keeps checks green.",
        agent: "build",
        tools: &["read", "write", "edit", "multiedit", "patch", "bash", "glob", "grep", "todo"],
        prompt: "Implement the task. Keep edits focused, follow the project instructions, and run the checks the project provides.",
        vision: false,
    },
    TaskSpec {
        id: "testing",
        label: "Testing",
        description: "Runs the project checks and fixes regressions.",
        agent: "build",
        tools: &["read", "glob", "grep", "bash", "edit"],
        prompt: "Verify the change. Run the relevant tests and checks, fix only regressions caused by this work, and report the exact commands and results.",
        vision: false,
    },
    TaskSpec {
        id: "review",
        label: "Review",
        description: "Read-only review; blocking issues first.",
        agent: "plan",
        tools: &["read", "glob", "grep", "bash"],
        prompt: "Review the result like a strict senior engineer. Report blocking issues first, then nits. Do not edit files.",
        vision: false,
    },
    TaskSpec {
        id: "docs",
        label: "Docs",
        description: "Writes README and SPEC notes.",
        agent: "build",
        tools: &["read", "write", "edit", "glob", "grep"],
        prompt: "Document the change where the project keeps its documentation. Match the existing tone and structure.",
        vision: false,
    },
    TaskSpec {
        id: "photos",
        label: "Photos & screenshots",
        description: "Vision model for images and screenshots.",
        agent: "general",
        tools: &["read", "glob"],
        prompt: "Describe and analyse the attached image or screenshot. Point out layout, text and visual problems precisely.",
        vision: true,
    },
];

const TASK_ORDER: &[&str] = &[
    "planning", "research", "coding", "testing", "review", "docs", "photos",
];
const DEFAULT_PIPELINE: &[&str] = &["planning", "coding", "testing", "review"];

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn store_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join("workflow.json"))
}

fn read_store(state: &SharedState) -> Map<String, Value> {
    store_file(state)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<Map<String, Value>>(&raw).ok())
        .unwrap_or_default()
}

fn write_store(state: &SharedState, data: &Map<String, Value>) -> Result<(), String> {
    let file = store_file(state)?;
    let raw =
        serde_json::to_string_pretty(&Value::Object(data.clone())).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())
}

fn task_models(state: &SharedState) -> Map<String, Value> {
    read_store(state)
        .get("taskModels")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

fn workflows(state: &SharedState) -> Vec<Value> {
    read_store(state)
        .get("workflows")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

fn set_task_models(state: &SharedState, models: &Map<String, Value>) -> Result<(), String> {
    let mut store = read_store(state);
    store.insert("taskModels".to_string(), Value::Object(models.clone()));
    write_store(state, &store)
}

fn set_workflows(state: &SharedState, list: &[Value]) -> Result<(), String> {
    let mut store = read_store(state);
    store.insert("workflows".to_string(), json!(list));
    write_store(state, &store)
}

fn current_model(state: &SharedState) -> String {
    super::settings::current_settings(state)
        .ok()
        .and_then(|v| {
            v.get("settings")
                .and_then(|s| s.get("model"))
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| "ultron-local".to_string())
}

/// Map a canonical task or common alias to the canonical name.
pub fn task_kind(value: &str) -> Option<&'static str> {
    let name = value.trim().to_ascii_lowercase();
    if TASKS.iter().any(|task| task.id == name) {
        return TASKS
            .iter()
            .find(|task| task.id == name)
            .map(|task| task.id);
    }
    match name.as_str() {
        "plan" | "planner" => Some("planning"),
        "code" | "coding" | "implement" => Some("coding"),
        "test" | "tests" | "verify" => Some("testing"),
        "image" | "images" | "vision" | "photo" => Some("photos"),
        "document" | "documentation" => Some("docs"),
        _ => None,
    }
}

fn task_spec(task: &str) -> &'static TaskSpec {
    TASKS
        .iter()
        .find(|spec| spec.id == task)
        .unwrap_or(&TASKS[2])
}

fn provider_of(model: &str) -> Option<&str> {
    model
        .find(':')
        .filter(|index| *index > 0)
        .map(|index| &model[..index])
}

fn model_usable(state: &SharedState, model: &str) -> bool {
    if model == "ultron-local" {
        return true;
    }
    if model.to_ascii_lowercase().starts_with("gemini") {
        return state
            .read()
            .map(|st| st.keys.contains_key("gemini"))
            .unwrap_or(true);
    }
    let Some(prefix) = provider_of(model) else {
        return true;
    };
    super::providers::provider_list(state)
        .iter()
        .find(|provider| provider.get("id").and_then(Value::as_str) == Some(prefix))
        .map(|provider| {
            provider
                .get("keyName")
                .and_then(Value::as_str)
                .map(|name| {
                    state
                        .read()
                        .map(|st| st.keys.contains_key(name))
                        .unwrap_or(true)
                })
                .unwrap_or(false)
        })
        .unwrap_or(true)
}

fn first_usable_model(state: &SharedState) -> String {
    let preferred = current_model(state);
    if model_usable(state, &preferred) {
        return preferred;
    }
    if let Ok(models) = super::agent::list_models(state, &json!({})) {
        if let Some(list) = models.get("models").and_then(Value::as_array) {
            for model in list {
                if let Some(id) = model.get("id").and_then(Value::as_str) {
                    if model_usable(state, id) {
                        return id.to_string();
                    }
                }
            }
        }
    }
    "ultron-local".to_string()
}

fn resolve_task_model(state: &SharedState, task: &str, explicit: Option<&str>) -> (String, String) {
    if let Some(model) = explicit.map(str::trim).filter(|value| !value.is_empty()) {
        return (model.to_string(), "explicit".to_string());
    }
    if let Some(assigned) = task_models(state).get(task).and_then(Value::as_str) {
        return (assigned.to_string(), "task".to_string());
    }
    (current_model(state), "default".to_string())
}

fn usable_task_model(
    state: &SharedState,
    task: &str,
    explicit: Option<&str>,
) -> (String, String, Option<String>) {
    let (model, source) = resolve_task_model(state, task, explicit);
    if model_usable(state, &model) {
        (model, source, None)
    } else {
        let fallback = first_usable_model(state);
        (fallback, "fallback".to_string(), Some(model))
    }
}

/// F090: per-task model assignments with the conversation model as fallback.
pub fn list_task_models(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let assigned = task_models(state);
    let fallback = current_model(state);
    let tasks: Vec<Value> = TASK_ORDER
        .iter()
        .map(|task| {
            let spec = task_spec(task);
            let chosen = assigned.get(*task).and_then(Value::as_str);
            json!({
                "task": spec.id,
                "label": spec.label,
                "description": spec.description,
                "agent": spec.agent,
                "tools": spec.tools,
                "vision": spec.vision,
                "model": chosen.unwrap_or(&fallback),
                "source": if chosen.is_some() { "task" } else { "default" },
            })
        })
        .collect();
    Ok(json!({ "status": "ok", "defaultModel": fallback, "tasks": tasks, "assigned": assigned }))
}

/// F090: assign a model to one task; empty / `default` clears the override.
pub fn set_task_model(state: &SharedState, args: &Value) -> Result<Value, String> {
    let requested = arg_str(args, "task")
        .or_else(|| arg_str(args, "kind"))
        .unwrap_or_default();
    let Some(task) = task_kind(&requested) else {
        return Ok(
            json!({ "status": "error", "code": "ETASK", "detail": format!("Unknown task: {requested}"), "tasks": TASK_ORDER }),
        );
    };
    let model = arg_str(args, "model")
        .unwrap_or_default()
        .trim()
        .to_string();
    let mut models = task_models(state);
    if model.is_empty()
        || matches!(model.as_str(), "default" | "inherit")
        || model == current_model(state)
    {
        models.remove(task);
    } else {
        models.insert(task.to_string(), json!(model));
    }
    set_task_models(state, &models)?;
    Ok(json!({
        "status": "ok",
        "task": task,
        "model": models.get(task).cloned().unwrap_or(Value::Null),
        "taskModels": models,
    }))
}

/// F090: explicit step/agent model > per-task assignment > conversation model.
pub fn resolve_task_model_cmd(state: &SharedState, args: &Value) -> Result<Value, String> {
    let task = task_kind(
        &arg_str(args, "task")
            .or_else(|| arg_str(args, "kind"))
            .unwrap_or_default(),
    )
    .unwrap_or("coding");
    let explicit = arg_str(args, "model");
    let (model, source) = resolve_task_model(state, task, explicit.as_deref());
    Ok(json!({ "status": "ok", "task": task, "model": model, "source": source }))
}

fn normalize_step(step: &Value, index: usize) -> Value {
    let (requested, supplied_model, supplied_agent, supplied_prompt, supplied_tools, supplied_id) =
        match step {
            Value::String(text) => (text.clone(), None, None, None, None, None),
            Value::Object(map) => (
                map.get("task")
                    .or_else(|| map.get("kind"))
                    .and_then(Value::as_str)
                    .unwrap_or("coding")
                    .to_string(),
                map.get("model").and_then(Value::as_str).map(str::to_string),
                map.get("agent").and_then(Value::as_str).map(str::to_string),
                map.get("prompt")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                map.get("tools").and_then(Value::as_array).cloned(),
                map.get("id").and_then(Value::as_str).map(str::to_string),
            ),
            _ => ("coding".to_string(), None, None, None, None, None),
        };
    let task = task_kind(&requested).unwrap_or("coding");
    let spec = task_spec(task);
    let model = supplied_model.filter(|value| !value.trim().is_empty());
    json!({
        "id": supplied_id.unwrap_or_else(|| format!("{task}-{}", index + 1)),
        "task": task,
        "label": spec.label,
        "agent": supplied_agent.unwrap_or_else(|| spec.agent.to_string()),
        "model": model,
        "prompt": supplied_prompt.unwrap_or_else(|| spec.prompt.to_string()),
        "tools": supplied_tools.unwrap_or_else(|| spec.tools.iter().map(|tool| json!(tool)).collect::<Vec<Value>>()),
    })
}

fn normalize_workflow_steps(state: &SharedState, workflow: &Value) -> Vec<Value> {
    workflow
        .get("steps")
        .and_then(Value::as_array)
        .map(|steps| {
            steps
                .iter()
                .enumerate()
                .map(|(index, step)| {
                    let mut step = normalize_step(step, index);
                    let task = step
                        .get("task")
                        .and_then(Value::as_str)
                        .unwrap_or("coding")
                        .to_string();
                    let explicit = step
                        .get("model")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    let (model, source) = resolve_task_model(state, &task, explicit.as_deref());
                    if let Some(object) = step.as_object_mut() {
                        object.insert("model".to_string(), json!(model));
                        object.insert("modelSource".to_string(), json!(source));
                    }
                    step
                })
                .collect()
        })
        .unwrap_or_default()
}

/// F090: build a workflow (goal + ordered steps) without running it.
pub fn plan_workflow(state: &SharedState, args: &Value) -> Result<Value, String> {
    let goal = arg_str(args, "goal")
        .or_else(|| arg_str(args, "prompt"))
        .or_else(|| arg_str(args, "task"))
        .unwrap_or_default()
        .trim()
        .to_string();
    if goal.is_empty() {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "goal is required" }));
    }
    let requested: Vec<Value> = args
        .get("steps")
        .and_then(Value::as_array)
        .filter(|steps| !steps.is_empty())
        .cloned()
        .unwrap_or_else(|| DEFAULT_PIPELINE.iter().map(|task| json!(task)).collect());
    let steps: Vec<Value> = requested
        .iter()
        .enumerate()
        .map(|(index, step)| {
            let mut step = normalize_step(step, index);
            let task = step
                .get("task")
                .and_then(Value::as_str)
                .unwrap_or("coding")
                .to_string();
            let explicit = step
                .get("model")
                .and_then(Value::as_str)
                .map(str::to_string);
            let (model, source) = resolve_task_model(state, &task, explicit.as_deref());
            if let Some(object) = step.as_object_mut() {
                object.insert("model".to_string(), json!(model));
                object.insert("modelSource".to_string(), json!(source));
            }
            step
        })
        .collect();
    let mut seen: Vec<&str> = Vec::new();
    for step in &steps {
        let task = step.get("task").and_then(Value::as_str).unwrap_or("coding");
        if !seen.contains(&task) {
            seen.push(task);
        }
    }
    let workflow = json!({
        "id": arg_str(args, "id").unwrap_or_else(|| format!("workflow-{}", chrono::Utc::now().timestamp_millis())),
        "name": arg_str(args, "name").unwrap_or_else(|| goal.chars().take(60).collect::<String>()),
        "goal": goal,
        "steps": steps,
        "createdAt": chrono::Utc::now().to_rfc3339(),
    });
    let mut out = json!({
        "status": "ok",
        "workflow": workflow,
        "tasks": seen,
    });
    if let Some(object) = out.as_object_mut() {
        if let Some(fields) = workflow.as_object() {
            for (key, value) in fields {
                object.insert(key.clone(), value.clone());
            }
        }
    }
    Ok(out)
}

/// F090: saved workflows.
pub fn list_workflows(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let list = workflows(state);
    Ok(json!({ "status": "ok", "workflows": list, "count": list.len() }))
}

/// F090: save (or replace) a workflow by id or name.
pub fn save_workflow(state: &SharedState, args: &Value) -> Result<Value, String> {
    let planned = if let Some(workflow) = args.get("workflow") {
        json!({ "status": "ok", "workflow": workflow })
    } else {
        plan_workflow(state, args)?
    };
    if planned.get("status").and_then(Value::as_str) != Some("ok") {
        return Ok(planned);
    }
    let workflow = planned.get("workflow").cloned().unwrap_or(Value::Null);
    let id = workflow.get("id").and_then(Value::as_str).unwrap_or("");
    let name = workflow.get("name").and_then(Value::as_str).unwrap_or("");
    let mut list = workflows(state);
    list.retain(|item| {
        item.get("id").and_then(Value::as_str) != Some(id)
            && item.get("name").and_then(Value::as_str) != Some(name)
    });
    list.push(workflow.clone());
    set_workflows(state, &list)?;
    Ok(json!({ "status": "ok", "workflow": workflow, "count": list.len() }))
}

/// F090: remove a saved workflow.
pub fn remove_workflow(state: &SharedState, args: &Value) -> Result<Value, String> {
    let key = arg_str(args, "id")
        .or_else(|| arg_str(args, "name"))
        .unwrap_or_default();
    let list = workflows(state);
    let next: Vec<Value> = list
        .iter()
        .filter(|item| {
            item.get("id").and_then(Value::as_str) != Some(key.as_str())
                && item.get("name").and_then(Value::as_str) != Some(key.as_str())
        })
        .cloned()
        .collect();
    if next.len() == list.len() {
        return Ok(
            json!({ "status": "error", "code": "ENOENT", "detail": format!("No workflow {key}") }),
        );
    }
    set_workflows(state, &next)?;
    Ok(json!({ "status": "ok", "removed": key, "count": next.len() }))
}

fn step_messages(step: &Value, prior: &[Value], goal: &str) -> Vec<Value> {
    let mut messages = Vec::new();
    if !prior.is_empty() {
        let summary: Vec<String> = prior
            .iter()
            .map(|entry| {
                format!(
                    "## {} ({})\n{}",
                    entry.get("label").and_then(Value::as_str).unwrap_or("Step"),
                    entry.get("model").and_then(Value::as_str).unwrap_or(""),
                    entry
                        .get("summary")
                        .or_else(|| entry.get("error"))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                )
            })
            .collect();
        messages.push(json!({ "role": "assistant", "content": format!("Previous steps produced:\n{}", summary.join("\n\n")) }));
    }
    let mut prompt = step
        .get("prompt")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if !goal.is_empty() {
        prompt.push_str(&format!("\n\nGoal: {goal}"));
    }
    if !prior.is_empty() {
        prompt.push_str("\n\nBuild on the previous steps; do not repeat their work.");
    }
    messages.push(json!({ "role": "user", "content": prompt }));
    messages
}

fn execute_step(
    state: &SharedState,
    step: &Value,
    goal: &str,
    prior: &[Value],
    max_turns: u64,
) -> Value {
    let task = step.get("task").and_then(Value::as_str).unwrap_or("coding");
    let explicit = step
        .get("model")
        .and_then(Value::as_str)
        .map(str::to_string);
    let (model, source, fallback_from) = usable_task_model(state, task, explicit.as_deref());
    let started = std::time::Instant::now();
    let messages = step_messages(step, prior, goal);
    let prompt = messages
        .last()
        .and_then(|entry| entry.get("content"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let out = super::agent::run_turn(
        state,
        &json!({
            "prompt": prompt,
            "model": model,
            "maxTurns": max_turns.max(1),
            "toolPolicy": if model == "ultron-local" { "off" } else { "full" },
        }),
    );
    let mut result = step.clone();
    let object = result.as_object_mut().expect("step is an object");
    object.insert("model".to_string(), json!(model));
    object.insert("modelSource".to_string(), json!(source));
    object.insert(
        "fallbackFrom".to_string(),
        fallback_from.map_or(Value::Null, Value::String),
    );
    object.insert("offline".to_string(), json!(model == "ultron-local"));
    object.insert(
        "ms".to_string(),
        json!(started.elapsed().as_millis() as u64),
    );
    match out {
        Ok(value) if value.get("status").and_then(Value::as_str) != Some("error") => {
            let summary = value
                .get("transcript")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter(|entry| entry.get("role").and_then(Value::as_str) == Some("assistant"))
                .filter_map(|entry| entry.get("content").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n");
            let summary: String = summary.chars().take(4000).collect();
            object.insert(
                "summary".to_string(),
                json!(if summary.is_empty() {
                    "(no assistant text)".to_string()
                } else {
                    summary
                }),
            );
            object.insert(
                "usage".to_string(),
                value
                    .get("usage")
                    .cloned()
                    .unwrap_or(json!({ "inputTokens": 0, "outputTokens": 0 })),
            );
            object.insert("status".to_string(), json!("ok"));
        }
        Ok(value) => {
            let detail = value
                .get("detail")
                .and_then(Value::as_str)
                .unwrap_or("step failed");
            object.insert("status".to_string(), json!("error"));
            object.insert("error".to_string(), json!(detail));
        }
        Err(error) => {
            object.insert("status".to_string(), json!("error"));
            object.insert("error".to_string(), json!(error));
        }
    }
    result
}

/// F090: run every step in order (or in parallel), each with its own model.
pub fn run_workflow(state: &SharedState, args: &Value) -> Result<Value, String> {
    let mut workflow = args.get("workflow").cloned();
    if workflow.is_none() {
        if let Some(name) = arg_str(args, "name") {
            workflow = workflows(state).into_iter().find(|item| {
                item.get("id").and_then(Value::as_str) == Some(name.as_str())
                    || item.get("name").and_then(Value::as_str) == Some(name.as_str())
            });
        }
    }
    let workflow = match workflow {
        Some(value) => value,
        None => {
            let planned = plan_workflow(state, args)?;
            if planned.get("status").and_then(Value::as_str) != Some("ok") {
                return Ok(planned);
            }
            planned.get("workflow").cloned().unwrap_or(Value::Null)
        }
    };
    let steps = normalize_workflow_steps(state, &workflow);
    if steps.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "workflow has no steps" }),
        );
    }
    let goal = arg_str(args, "prompt")
        .or_else(|| {
            workflow
                .get("goal")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_default();
    let max_turns = args.get("maxTurns").and_then(Value::as_u64).unwrap_or(4);
    let parallel = args
        .get("parallel")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let started = std::time::Instant::now();

    let results: Vec<Value> = if parallel {
        std::thread::scope(|scope| {
            let handles: Vec<_> = steps
                .iter()
                .map(|step| {
                    let goal = goal.clone();
                    scope.spawn(move || execute_step(state, step, &goal, &[], max_turns))
                })
                .collect();
            handles
                .into_iter()
                .filter_map(|handle| handle.join().ok())
                .collect()
        })
    } else {
        let mut prior: Vec<Value> = Vec::new();
        let mut results = Vec::new();
        for step in &steps {
            let result = execute_step(state, step, &goal, &prior, max_turns);
            if result.get("status").and_then(Value::as_str) == Some("ok") {
                prior.push(result.clone());
            }
            results.push(result);
        }
        results
    };

    let failed = results
        .iter()
        .filter(|result| result.get("status").and_then(Value::as_str) == Some("error"))
        .count();
    let succeeded = results.len() - failed;
    let status = if failed == 0 {
        "ok"
    } else if succeeded > 0 {
        "partial"
    } else {
        "failed"
    };
    let mut usage_in = 0u64;
    let mut usage_out = 0u64;
    for result in &results {
        if let Some(usage) = result.get("usage") {
            usage_in += usage
                .get("inputTokens")
                .or_else(|| usage.get("promptTokens"))
                .and_then(Value::as_u64)
                .unwrap_or(0);
            usage_out += usage
                .get("outputTokens")
                .or_else(|| usage.get("completionTokens"))
                .and_then(Value::as_u64)
                .unwrap_or(0);
        }
    }
    let mut models: Vec<&str> = Vec::new();
    for result in &results {
        let model = result.get("model").and_then(Value::as_str).unwrap_or("");
        if !models.contains(&model) {
            models.push(model);
        }
    }
    Ok(json!({
        "status": status,
        "ok": failed == 0,
        "id": workflow.get("id").cloned().unwrap_or(Value::Null),
        "name": workflow.get("name").cloned().unwrap_or(Value::Null),
        "goal": goal,
        "steps": results,
        "failed": failed,
        "parallel": parallel,
        "durationMs": started.elapsed().as_millis() as u64,
        "usage": { "inputTokens": usage_in, "outputTokens": usage_out },
        "models": models,
    }))
}

/// F090: one sub-agent for one task, with that task's model.
pub fn delegate(state: &SharedState, args: &Value) -> Result<Value, String> {
    let requested = arg_str(args, "task")
        .or_else(|| arg_str(args, "kind"))
        .unwrap_or_default();
    let task = task_kind(&requested).unwrap_or("coding");
    let spec = task_spec(task);
    let explicit = arg_str(args, "model");
    let (model, source, fallback_from) = usable_task_model(state, task, explicit.as_deref());
    let agent = arg_str(args, "agent").unwrap_or_else(|| spec.agent.to_string());
    let prompt = arg_str(args, "prompt")
        .or_else(|| arg_str(args, "goal"))
        .unwrap_or_default()
        .trim()
        .to_string();
    if prompt.is_empty() {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "prompt is required" }));
    }
    let out = super::agent::run_turn(
        state,
        &json!({ "prompt": prompt, "model": model, "maxTurns": args.get("maxTurns").and_then(Value::as_u64).unwrap_or(4).max(1) }),
    )?;
    let mut result = out;
    let tools = result.get("tools").cloned().unwrap_or(json!(spec.tools));
    if let Some(object) = result.as_object_mut() {
        object.insert("task".to_string(), json!(task));
        object.insert("agent".to_string(), json!(agent));
        object.insert("requestedModel".to_string(), json!(model));
        object.insert("modelSource".to_string(), json!(source));
        object.insert(
            "fallbackFrom".to_string(),
            fallback_from.map_or(Value::Null, Value::String),
        );
        object.insert("tools".to_string(), tools);
    }
    Ok(result)
}
