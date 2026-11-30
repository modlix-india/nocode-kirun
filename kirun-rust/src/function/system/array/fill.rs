//! Port of kirun-js `function/system/array/Fill.ts`.

use async_trait::async_trait;

use super::abstract_array_function::*;
use crate::function::AbstractFunction;
use crate::model::{FunctionOutput, FunctionSignature};
use crate::runtime::function_execution_parameters::FunctionExecutionParameters;
use crate::util::duplicate::duplicate;
use crate::{KIRunError, Map, Result, Value};

pub struct Fill {
    signature: FunctionSignature,
}

impl Fill {
    pub fn new() -> Self {
        Fill {
            signature: AbstractArrayFunction::signature(
                "Fill",
                vec![AbstractArrayFunction::parameter_array_source(), AbstractArrayFunction::parameter_int_source_from(), AbstractArrayFunction::parameter_int_length(), AbstractArrayFunction::parameter_any(), AbstractArrayFunction::parameter_boolean_in_place()],
                AbstractArrayFunction::event_result_array(),
            ),
        }
    }
}

impl Default for Fill {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl AbstractFunction for Fill {
    fn get_signature(&self) -> &FunctionSignature {
        &self.signature
    }

    async fn internal_execute(&self, context: &mut FunctionExecutionParameters) -> Result<FunctionOutput> {
        let mut source = arg_array(context, "source")?;
        apply(&mut source, args_of(context))?;
        Ok(output_of(AbstractArrayFunction::EVENT_RESULT_NAME, Value::Array(source)))
    }

    array_in_place!();
}

fn apply(source: &mut Vec<Value>, args: &Map<Value>) -> Result<()> {
    let srcfrom = get_i64(args, "srcFrom");
    let mut length = get_i64(args, "length");
    let element = get(args, "element");

    if srcfrom < 0 {
        return Err(KIRunError::runtime(format!(
            "Arrays out of bound trying to access {} index",
            srcfrom
        )));
    }

    if length == -1 {
        length = source.len() as i64 - srcfrom;
    }

    let add = srcfrom + length - source.len() as i64;
    for _ in 0..add.max(0) {
        source.push(Value::Null);
    }

    for i in srcfrom..srcfrom + length {
        source[i as usize] = if element.is_null() { Value::Null } else { duplicate(&element) };
    }
    Ok(())
}
