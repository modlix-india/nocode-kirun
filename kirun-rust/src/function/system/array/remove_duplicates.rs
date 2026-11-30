//! Port of kirun-js `function/system/array/RemoveDuplicates.ts`.

use async_trait::async_trait;

use super::abstract_array_function::*;
use crate::function::AbstractFunction;
use crate::model::{FunctionOutput, FunctionSignature};
use crate::runtime::function_execution_parameters::FunctionExecutionParameters;
use crate::util::deep_equal::deep_equal;
use crate::{KIRunError, Map, Result, Value};

pub struct RemoveDuplicates {
    signature: FunctionSignature,
}

impl RemoveDuplicates {
    pub fn new() -> Self {
        RemoveDuplicates {
            signature: AbstractArrayFunction::signature(
                "RemoveDuplicates",
                vec![AbstractArrayFunction::parameter_array_source(), AbstractArrayFunction::parameter_int_source_from(), AbstractArrayFunction::parameter_int_length(), AbstractArrayFunction::parameter_boolean_in_place()],
                AbstractArrayFunction::event_result_array(),
            ),
        }
    }
}

impl Default for RemoveDuplicates {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl AbstractFunction for RemoveDuplicates {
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
    let size = source.len() as i64;

    if length == -1 {
        length = size - srcfrom;
    }

    if srcfrom + length > size {
        return Err(KIRunError::runtime(format!(
            "Array has no elements from {} to {} as the array size is {}",
            srcfrom,
            srcfrom + length,
            size
        )));
    }

    let to = srcfrom + length;

    let mut i = to - 1;
    while i >= srcfrom {
        let mut j = i - 1;
        while j >= srcfrom {
            if deep_equal(&at(source, i), &at(source, j)) {
                if (i as usize) < source.len() {
                    source.remove(i as usize);
                }
                break;
            }
            j -= 1;
        }
        i -= 1;
    }
    Ok(())
}
