import { FunctionOutput } from '../../../model/FunctionOutput';
import { FunctionExecutionParameters } from '../../../runtime/FunctionExecutionParameters';

import { Schema } from '../../../json/schema/Schema';
import { Event } from '../../../model/Event';
import { EventResult } from '../../../model/EventResult';
import { FunctionSignature } from '../../../model/FunctionSignature';
import { Parameter } from '../../../model/Parameter';
import { Namespaces } from '../../../namespaces/Namespaces';
import { isNullValue } from '../../../util/NullCheck';
import { duplicate } from '../../../util/duplicate';
import { AbstractFunction } from '../../AbstractFunction';
import { InPlace, InPlaceKind } from '../../../runtime/InPlace';

const VALUE = 'value';
const SOURCE = 'source';
const KEY = 'key';
const IN_PLACE = InPlace.PARAMETER_NAME;

export class ObjectDeleteKey extends AbstractFunction {
    public constructor() {
        super();
        this.signature = new FunctionSignature('ObjectDeleteKey')
            .setNamespace(Namespaces.SYSTEM_OBJECT)
            .setParameters(
                new Map([
                    Parameter.ofEntry(SOURCE, Schema.ofAny(SOURCE)),
                    Parameter.ofEntry(KEY, Schema.ofString(KEY)),
                    Parameter.ofEntry(IN_PLACE, Schema.ofBoolean(IN_PLACE).setDefaultValue(false)),
                ]),
            )
            .setEvents(
                new Map([Event.outputEventMapEntry(new Map([[VALUE, Schema.ofAny(VALUE)]]))]),
            );
    }

    private readonly signature;
    public getSignature(): FunctionSignature {
        return this.signature;
    }

    public getInPlaceKind(): InPlaceKind | undefined {
        return InPlaceKind.ARRAY_OR_OBJECT;
    }

    protected async internalExecute(context: FunctionExecutionParameters): Promise<FunctionOutput> {
        let source = context.getArguments()?.get(SOURCE);
        let key = context.getArguments()?.get(KEY);

        if (isNullValue(source))
            return new FunctionOutput([EventResult.outputOf(new Map([[VALUE, undefined]]))]);

        if (!context.isInPlace()) source = duplicate(source);
        delete source[key];

        return new FunctionOutput([EventResult.outputOf(new Map([[VALUE, source]]))]);
    }
}
