//! Port of kirun-js `function/system/array/AddFirst.ts`.

use async_trait::async_trait;

use super::abstract_array_function::*;
use crate::function::AbstractFunction;
use crate::model::{FunctionOutput, FunctionSignature};
use crate::runtime::function_execution_parameters::FunctionExecutionParameters;
use crate::{Map, Result, Value};

pub struct AddFirst {
    signature: FunctionSignature,
}

impl AddFirst {
    pub fn new() -> Self {
        AddFirst {
            signature: AbstractArrayFunction::signature(
                "AddFirst",
                vec![AbstractArrayFunction::parameter_array_source(), AbstractArrayFunction::parameter_any(), AbstractArrayFunction::parameter_boolean_in_place()],
                AbstractArrayFunction::event_result_array(),
            ),
        }
    }
}

impl Default for AddFirst {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl AbstractFunction for AddFirst {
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

/// JS `source.splice(0, 0, element)`.
fn apply(source: &mut Vec<Value>, args: &Map<Value>) -> Result<()> {
    source.insert(0, get(args, "element"));
    Ok(())
}
