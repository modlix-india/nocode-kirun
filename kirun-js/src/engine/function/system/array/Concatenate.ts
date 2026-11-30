import { EventResult } from '../../../model/EventResult';
import { FunctionOutput } from '../../../model/FunctionOutput';
import { FunctionExecutionParameters } from '../../../runtime/FunctionExecutionParameters';
import { AbstractArrayFunction } from './AbstractArrayFunction';

export class Concatenate extends AbstractArrayFunction {
    public constructor() {
        super(
            'Concatenate',
            [
                AbstractArrayFunction.PARAMETER_ARRAY_SOURCE,
                AbstractArrayFunction.PARAMETER_ARRAY_SECOND_SOURCE,
                AbstractArrayFunction.PARAMETER_BOOLEAN_IN_PLACE,
            ],
            AbstractArrayFunction.EVENT_RESULT_ARRAY,
        );
    }

    protected async internalExecute(context: FunctionExecutionParameters): Promise<FunctionOutput> {
        let source: any[] = context
            ?.getArguments()
            ?.get(AbstractArrayFunction.PARAMETER_ARRAY_SOURCE.getParameterName());

        let secondSource: any[] = context
            ?.getArguments()
            ?.get(AbstractArrayFunction.PARAMETER_ARRAY_SECOND_SOURCE.getParameterName());

        if (context.isInPlace()) {
            // Append onto source itself. The length is read once, so concatenating an array
            // with itself doubles it instead of looping forever.
            const count = secondSource.length;
            for (let i = 0; i < count; i++) source.push(secondSource[i]);
            return new FunctionOutput([
                EventResult.outputOf(new Map([[AbstractArrayFunction.EVENT_RESULT_NAME, source]])),
            ]);
        }

        return new FunctionOutput([
            EventResult.outputOf(
                new Map([[AbstractArrayFunction.EVENT_RESULT_NAME, [...source, ...secondSource]]]),
            ),
        ]);
    }
}
