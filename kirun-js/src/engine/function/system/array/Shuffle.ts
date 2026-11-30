import { EventResult } from '../../../model/EventResult';
import { FunctionOutput } from '../../../model/FunctionOutput';
import { FunctionExecutionParameters } from '../../../runtime/FunctionExecutionParameters';
import { AbstractArrayFunction } from './AbstractArrayFunction';

export class Shuffle extends AbstractArrayFunction {
    public constructor() {
        super('Shuffle', [Shuffle.PARAMETER_ARRAY_SOURCE, Shuffle.PARAMETER_BOOLEAN_IN_PLACE], Shuffle.EVENT_RESULT_ARRAY);
    }

    protected async internalExecute(context: FunctionExecutionParameters): Promise<FunctionOutput> {
        let source: any[] = context
            ?.getArguments()
            ?.get(Shuffle.PARAMETER_ARRAY_SOURCE.getParameterName());

        if (source.length <= 1)
            return new FunctionOutput([
                EventResult.outputOf(new Map([[AbstractArrayFunction.EVENT_RESULT_NAME, source]])),
            ]);

        if (!context.isInPlace()) source = [...source];
        let x: number = 0;
        let size: number = source.length;

        for (let i: number = 0; i < size; i++) {
            let y: number = Math.floor(Math.random() * size) % size;
            let temp: any = source[x];
            source[x] = source[y];
            source[y] = temp;
            x = y;
        }

        return new FunctionOutput([
            EventResult.outputOf(new Map([[AbstractArrayFunction.EVENT_RESULT_NAME, source]])),
        ]);
    }
}
