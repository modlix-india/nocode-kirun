import { Namespaces } from '../../../namespaces/Namespaces';
import { NamespaceFunctionRepository } from '../NamespaceFunctionRepository';
import { loadRarelyUsedFunctions } from '../rare/RarelyUsed';
import { ObjectDeleteKey } from './ObjectDeleteKey';
import { ObjectEntries } from './ObjectEntries';
import { ObjectKeys } from './ObjectKeys';
import { ObjectPutValue } from './ObjectPutValue';
import { ObjectValues } from './ObjectValues';

/**
 * The System.Object functions. A name in place of a function marks one that the
 * apps barely call: its code is in rare/RarelyUsedFunctions.ts and loads on the
 * first find() of it.
 */
export class ObjectFunctionRepository extends NamespaceFunctionRepository {
    public constructor() {
        super(
            Namespaces.SYSTEM_OBJECT,
            [
                new ObjectValues(),
                new ObjectKeys(),
                new ObjectEntries(),
                new ObjectDeleteKey(),
                new ObjectPutValue(),
                'ObjectConvert',
            ],
            () => loadRarelyUsedFunctions(Namespaces.SYSTEM_OBJECT),
        );
    }
}
