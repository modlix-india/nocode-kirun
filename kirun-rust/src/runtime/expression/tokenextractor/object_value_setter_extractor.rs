//! Port of kirun-js `runtime/expression/tokenextractor/ObjectValueSetterExtractor.ts`.

use super::token_value_extractor::{retrieve_element_from, split_path, TokenValueExtractor, ValuesMap};
use crate::runtime::expression::js;
use crate::runtime::expression::operation::Operation;
use crate::util::duplicate::duplicate;
use crate::util::string::string_formatter::StringFormatter;
use crate::{KIRunError, Result, Value};

pub struct ObjectValueSetterExtractor {
    store: Value,
    prefix: String,
}

fn runtime_err(format: &str, param: &str) -> KIRunError {
    KIRunError::runtime(StringFormatter::format(format, &[param]))
}

fn empty_for(next_op: Operation) -> Value {
    if next_op == Operation::OBJECT_OPERATOR {
        Value::Object(serde_json::Map::new())
    } else {
        Value::Array(Vec::new())
    }
}

/// JS `isArrayIndex`: `/^-?\d+$/`.
fn is_array_index(segment: &str) -> bool {
    let b = segment.strip_prefix('-').unwrap_or(segment);
    !b.is_empty() && b.chars().all(|c| c.is_ascii_digit())
}

fn strip_quotes(segment: &str) -> String {
    let quoted = segment.len() >= 2
        && ((segment.starts_with('"') && segment.ends_with('"'))
            || (segment.starts_with('\'') && segment.ends_with('\'')));
    if quoted {
        segment[1..segment.len() - 1].to_string()
    } else {
        segment.to_string()
    }
}

fn get_op_for_segment(segment: &str) -> Operation {
    if is_array_index(segment) || segment.starts_with('[') {
        Operation::ARRAY_OPERATOR
    } else {
        Operation::OBJECT_OPERATOR
    }
}

/// JS `parseBracketSegments`: `addresses[0]` -> `["addresses", "0"]`.
fn parse_bracket_segments(part: &str) -> Vec<String> {
    let chars: Vec<char> = part.chars().collect();
    let mut segments = Vec::new();
    let mut start = 0;
    let mut i = 0;

    while i < chars.len() {
        if chars[i] == '[' {
            if i > start {
                segments.push(chars[start..i].iter().collect());
            }
            let mut end = i + 1;
            let mut in_quote = false;
            let mut quote_char = '\0';
            while end < chars.len() {
                if in_quote {
                    if chars[end] == quote_char && chars[end - 1] != '\\' {
                        in_quote = false;
                    }
                } else if chars[end] == '"' || chars[end] == '\'' {
                    in_quote = true;
                    quote_char = chars[end];
                } else if chars[end] == ']' {
                    break;
                }
                end += 1;
            }
            segments.push(chars[i + 1..end.min(chars.len())].iter().collect());
            start = end + 1;
            i = start;
        } else {
            i += 1;
        }
    }

    if start < chars.len() {
        segments.push(chars[start..].iter().collect());
    }

    if segments.is_empty() {
        vec![part.to_string()]
    } else {
        segments
    }
}

fn array_index(mem: &str) -> Result<usize> {
    let index = js::parse_int(mem).ok_or_else(|| runtime_err("Expected an array index but found $", mem))?;
    if index < 0.0 {
        return Err(runtime_err("Array index is out of bound - $", mem));
    }
    Ok(index as usize)
}

fn get_data_from_array<'a>(el: &'a mut Value, mem: &str, next_op: Operation) -> Result<&'a mut Value> {
    let Value::Array(arr) = el else {
        return Err(runtime_err("Expected an array but found $", &js::to_js_string(el)));
    };
    let index = array_index(mem)?;
    if arr.len() <= index {
        arr.resize(index + 1, Value::Null);
    }
    if arr[index].is_null() {
        arr[index] = empty_for(next_op);
    }
    Ok(&mut arr[index])
}

fn get_data_from_object<'a>(el: &'a mut Value, mem: &str, next_op: Operation) -> Result<&'a mut Value> {
    let Value::Object(obj) = el else {
        return Err(runtime_err("Expected an object but found $", &js::to_js_string(el)));
    };
    let je = obj.entry(mem.to_string()).or_insert(Value::Null);
    if je.is_null() {
        *je = empty_for(next_op);
    }
    Ok(je)
}

fn step<'a>(el: &'a mut Value, segment: &str, next_op: Operation) -> Result<&'a mut Value> {
    if is_array_index(segment) && el.is_array() {
        get_data_from_array(el, segment, next_op)
    } else {
        get_data_from_object(el, &strip_quotes(segment), next_op)
    }
}

fn put_data_in_array(el: &mut Value, mem: &str, value: Value, overwrite: bool, delete_on_null: bool) -> Result<()> {
    let Value::Array(arr) = el else {
        return Err(runtime_err("Expected an array but found $", &js::to_js_string(el)));
    };
    let index = array_index(mem)?;
    if overwrite || arr.get(index).map_or(true, Value::is_null) {
        if delete_on_null && value.is_null() {
            if index < arr.len() {
                arr.remove(index);
            }
        } else {
            if arr.len() <= index {
                arr.resize(index + 1, Value::Null);
            }
            arr[index] = value;
        }
    }
    Ok(())
}

fn put_data_in_object(el: &mut Value, mem: &str, value: Value, overwrite: bool, delete_on_null: bool) -> Result<()> {
    let Value::Object(obj) = el else {
        return Err(runtime_err("Expected an object but found $", &js::to_js_string(el)));
    };
    if overwrite || obj.get(mem).map_or(true, Value::is_null) {
        if delete_on_null && value.is_null() {
            obj.shift_remove(mem);
        } else {
            obj.insert(mem.to_string(), value);
        }
    }
    Ok(())
}

impl ObjectValueSetterExtractor {
    pub fn new(store: Value, prefix: impl Into<String>) -> Self {
        Self { store, prefix: prefix.into() }
    }

    pub fn set_store(&mut self, store: Value) -> &mut Self {
        self.store = store;
        self
    }

    /// JS `setValue(token, value, overwrite = true, deleteOnNull = false)`.
    pub fn set_value(&mut self, token: &str, value: Value, overwrite: bool, delete_on_null: bool) -> Result<()> {
        self.store = duplicate(&self.store);
        modify_store(&mut self.store, token, value, overwrite, delete_on_null)
    }

    /// `set_value` on `store` itself, with no copy: what `System.Object.ObjectPutValue` does with
    /// `inPlace = true`. All or nothing: the walk is checked first, so a path that fails leaves
    /// `store` exactly as it was (the copying `set_value` gets that from working on a copy).
    pub fn set_value_in_place(
        store: &mut Value,
        token: &str,
        value: Value,
        overwrite: bool,
        delete_on_null: bool,
    ) -> Result<()> {
        check_store(store, token)?;
        modify_store(store, token, value, overwrite, delete_on_null)
    }
}

/// A node `check_store` walks: one that exists, or one `modify_store` would create.
enum Probe<'a> {
    Real(&'a Value),
    New(Operation),
}

impl Probe<'_> {
    fn is_array(&self) -> bool {
        match self {
            Probe::Real(v) => v.is_array(),
            Probe::New(op) => *op == Operation::ARRAY_OPERATOR,
        }
    }

    fn is_object(&self) -> bool {
        match self {
            Probe::Real(v) => v.is_object(),
            Probe::New(op) => *op == Operation::OBJECT_OPERATOR,
        }
    }

    /// The value `modify_store` would name in its error message.
    fn shown(&self) -> String {
        match self {
            Probe::Real(v) => js::to_js_string(v),
            Probe::New(op) => js::to_js_string(&empty_for(*op)),
        }
    }
}

/// The error `put_data_in_*` / `get_data_from_*` would raise at `segment`, if any.
fn check_segment(el: &Probe, segment: &str) -> Result<()> {
    if is_array_index(segment) && el.is_array() {
        array_index(segment)?;
    } else if !el.is_object() {
        return Err(runtime_err("Expected an object but found $", &el.shown()));
    }
    Ok(())
}

/// `step` without changing anything: the child `modify_store` would walk into.
fn probe_step<'a>(el: Probe<'a>, segment: &str, next_op: Operation) -> Result<Probe<'a>> {
    check_segment(&el, segment)?;
    let Probe::Real(v) = el else { return Ok(Probe::New(next_op)) };
    let child = if is_array_index(segment) && v.is_array() {
        v.as_array().and_then(|a| a.get(array_index(segment).ok()?))
    } else {
        v.as_object().and_then(|o| o.get(&strip_quotes(segment)))
    };
    Ok(match child {
        Some(c) if !c.is_null() => Probe::Real(c),
        _ => Probe::New(next_op),
    })
}

/// Walks `string_token` over `store` as `modify_store` would, without changing anything, and
/// returns the error `modify_store` would raise part way through, if any.
fn check_store(store: &Value, string_token: &str) -> Result<()> {
    let parts = split_path(string_token);

    if parts.len() < 2 {
        return Err(runtime_err("Invalid path: $", string_token));
    }

    let mut el = Probe::Real(store);

    for i in 1..parts.len() - 1 {
        let segments = parse_bracket_segments(&parts[i]);
        for j in 0..segments.len() {
            let next_op = if j == segments.len() - 1 {
                get_op_for_segment(if i == parts.len() - 2 { &parts[parts.len() - 1] } else { &parts[i + 1] })
            } else if is_array_index(&segments[j + 1]) {
                Operation::ARRAY_OPERATOR
            } else {
                Operation::OBJECT_OPERATOR
            };
            el = probe_step(el, &segments[j], next_op)?;
        }
    }

    let final_segments = parse_bracket_segments(&parts[parts.len() - 1]);
    for j in 0..final_segments.len() - 1 {
        let next_op = if is_array_index(&final_segments[j + 1]) {
            Operation::ARRAY_OPERATOR
        } else {
            Operation::OBJECT_OPERATOR
        };
        el = probe_step(el, &final_segments[j], next_op)?;
    }

    check_segment(&el, &final_segments[final_segments.len() - 1])
}

fn modify_store(store: &mut Value, string_token: &str, value: Value, overwrite: bool, delete_on_null: bool) -> Result<()> {
    let parts = split_path(string_token);

    if parts.len() < 2 {
        return Err(runtime_err("Invalid path: $", string_token));
    }

    let mut el: &mut Value = store;

    for i in 1..parts.len() - 1 {
        let segments = parse_bracket_segments(&parts[i]);
        for j in 0..segments.len() {
            let next_op = if j == segments.len() - 1 {
                get_op_for_segment(if i == parts.len() - 2 { &parts[parts.len() - 1] } else { &parts[i + 1] })
            } else if is_array_index(&segments[j + 1]) {
                Operation::ARRAY_OPERATOR
            } else {
                Operation::OBJECT_OPERATOR
            };
            el = step(el, &segments[j], next_op)?;
        }
    }

    let final_segments = parse_bracket_segments(&parts[parts.len() - 1]);
    for j in 0..final_segments.len() - 1 {
        let next_op = if is_array_index(&final_segments[j + 1]) {
            Operation::ARRAY_OPERATOR
        } else {
            Operation::OBJECT_OPERATOR
        };
        el = step(el, &final_segments[j], next_op)?;
    }

    let last_segment = &final_segments[final_segments.len() - 1];
    if is_array_index(last_segment) && el.is_array() {
        put_data_in_array(el, last_segment, value, overwrite, delete_on_null)
    } else {
        put_data_in_object(el, &strip_quotes(last_segment), value, overwrite, delete_on_null)
    }
}

impl TokenValueExtractor for ObjectValueSetterExtractor {
    fn get_prefix(&self) -> &str {
        &self.prefix
    }

    fn get_store(&self) -> Value {
        self.store.clone()
    }

    fn get_value_internal(&self, token: &str, values_map: Option<&ValuesMap>) -> Result<Value> {
        let parts = split_path(token);
        retrieve_element_from(token, &parts, 1, &self.store, values_map)
    }
}
