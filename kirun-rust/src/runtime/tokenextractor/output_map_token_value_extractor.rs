//! Port of kirun-js `runtime/tokenextractor/OutputMapTokenValueExtractor.ts`.

use crate::runtime::expression::tokenextractor::token_value_extractor::{
    plain_path_segments, retrieve_element_from, split_path_ref, value_at_mut, TokenValueExtractor, ValuesMap,
};
use crate::runtime::tokenextractor::context_token_value_extractor::ContextTokenValueExtractor;
use crate::{Result, Value};
#[allow(unused_imports)]
use crate::{Map, Shared};
#[allow(unused_imports)]
use crate::runtime::function_execution_parameters::{ContextMap, StepAlias, StepAliases, StepsMap};

pub struct OutputMapTokenValueExtractor {
    store: Shared<StepsMap>,
    /// Results that read a context value a step changed in place (`inPlace = true`).
    aliases: Option<Shared<StepAliases>>,
}

impl OutputMapTokenValueExtractor {
    pub const PREFIX: &'static str = "Steps.";

    pub fn new(store: Shared<StepsMap>) -> Self {
        Self { store, aliases: None }
    }

    pub fn with_aliases(store: Shared<StepsMap>, aliases: Shared<StepAliases>) -> Self {
        Self { store, aliases: Some(aliases) }
    }

    /// The alias for `step`'s `event`, if that step changed a value in place.
    fn alias(&self, step: &str, event: &str) -> Option<StepAlias> {
        let aliases = self.aliases.as_ref()?.read_recursive();
        if aliases.is_empty() {
            return None;
        }
        aliases.get(step).filter(|a| a.event == event).cloned()
    }

    /// The value `path` + `tail` names in the alias's context (`tail` is what followed the
    /// parameter name in the Steps token: `""`, `.a`, `[2].b`, ...).
    fn read_alias(alias: &StepAlias, tail: &str, values_map: Option<&ValuesMap>) -> Result<Value> {
        let token = format!("{}{}", alias.path, tail);
        ContextTokenValueExtractor::new(alias.context.clone()).get_value_with(&token, values_map)
    }

    /// `results` with an aliased parameter replaced by the value it reads.
    fn event_value(results: &Map<Value>, alias: Option<&StepAlias>) -> Value {
        Value::Object(
            results
                .iter()
                .map(|(k, v)| match alias {
                    Some(a) if &a.param == k => (k.clone(), Self::read_alias(a, "", None).unwrap_or(Value::Null)),
                    _ => (k.clone(), v.clone()),
                })
                .collect(),
        )
    }
}

impl TokenValueExtractor for OutputMapTokenValueExtractor {
    fn get_prefix(&self) -> &str {
        Self::PREFIX
    }

    fn get_store(&self) -> Value {
        let steps = self.store.read();
        Value::Object(
            steps
                .iter()
                .map(|(step, events)| {
                    let ev: serde_json::Map<String, Value> = events
                        .iter()
                        .map(|(event, results)| {
                            let alias = self.alias(step, event);
                            (event.clone(), Self::event_value(results, alias.as_ref()))
                        })
                        .collect();
                    (step.clone(), Value::Object(ev))
                })
                .collect(),
        )
    }

    fn get_value_internal(&self, token: &str, values_map: Option<&ValuesMap>) -> Result<Value> {
        let mut parts = split_path_ref(token);
        let steps = self.store.read_recursive();

        let mut ind = 1;
        let Some(events) = parts.get(ind).and_then(|p| steps.get(*p)) else { return Ok(Value::Null) };
        ind += 1;
        if ind >= parts.len() {
            return Ok(Value::Null);
        }

        let Some(each_event) = events.get(parts[ind]) else { return Ok(Value::Null) };
        let alias = self.alias(parts[1], parts[ind]);
        ind += 1;
        if ind == parts.len() {
            return Ok(Self::event_value(each_event, alias.as_ref()));
        }

        let part = parts[ind];
        let name = part.find('[').map_or(part, |bracket| &part[..bracket]);
        if let Some(alias) = alias.filter(|a| a.param == name) {
            // `part` is a slice of `token`; everything after the parameter name is the tail.
            let tail_start = part.as_ptr() as usize - token.as_ptr() as usize + name.len();
            let tail = &token[tail_start..];
            drop(steps);
            return Self::read_alias(&alias, tail, values_map);
        }

        match part.find('[') {
            None => {
                let element = each_event.get(part).unwrap_or(&Value::Null);
                retrieve_element_from(token, &parts, ind + 1, element, values_map)
            }
            Some(bracket) => {
                // `result[2]`: start from `result` and walk the bracket tail (JS wraps the
                // value in a one-key object and walks the whole part; the result is the same).
                let element = each_event.get(&part[..bracket]).unwrap_or(&Value::Null);
                parts[ind] = &part[bracket..];
                retrieve_element_from(token, &parts, ind, element, values_map)
            }
        }
    }

    /// `Steps.<step>.<event>.<param>...`: the step, event and parameter names, then the path.
    fn write_back(&self, token: &str, value: Value) -> bool {
        let parts = split_path_ref(token);
        let Some(segments) = parts.get(1..).and_then(plain_path_segments) else { return false };
        let [step, event, param, rest @ ..] = segments.as_slice() else { return false };
        if let Some(alias) = self.alias(step, event).filter(|a| &a.param == param) {
            let mut path = alias.path.clone();
            for seg in rest {
                if seg.chars().all(|c| c.is_ascii_digit()) {
                    path.push_str(&format!("[{seg}]"));
                } else {
                    path.push('.');
                    path.push_str(seg);
                }
            }
            return ContextTokenValueExtractor::new(alias.context.clone()).write_back(&path, value);
        }
        let mut steps = self.store.write();
        let Some(root) = steps.get_mut(step).and_then(|e| e.get_mut(event)).and_then(|p| p.get_mut(param)) else {
            return false;
        };
        match value_at_mut(root, rest) {
            Some(slot) => {
                *slot = value;
                true
            }
            None => false,
        }
    }
}
