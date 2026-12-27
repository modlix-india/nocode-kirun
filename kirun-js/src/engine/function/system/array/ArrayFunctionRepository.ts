import { Namespaces } from '../../../namespaces/Namespaces';
import { NamespaceFunctionRepository } from '../NamespaceFunctionRepository';
import { loadRarelyUsedFunctions } from '../rare/RarelyUsed';
import { Concatenate } from './Concatenate';
import { AddFirst } from './AddFirst';
import { ArrayToArrayOfObjects } from './ArrayToArrayOfObjects';
import { Delete } from './Delete';
import { DeleteFrom } from './DeleteFrom';
import { IndexOf } from './IndexOf';
import { Reverse } from './Reverse';
import { Sort } from './Sort';
import { SubArray } from './SubArray';
import { Insert } from './Insert';
import { InsertLast } from './InsertLast';
import { RemoveDuplicates } from './RemoveDuplicates';
import { ArrayToObject } from './ArrayToObject';
import { Join } from './Join';

/**
 * The System.Array functions. A name in place of a function marks one that the
 * apps barely call: its code is in rare/RarelyUsedFunctions.ts and loads on the
 * first find() of it.
 */
export class ArrayFunctionRepository extends NamespaceFunctionRepository {
    public constructor() {
        super(
            Namespaces.SYSTEM_ARRAY,
            [
                new Concatenate(),
                new AddFirst(),
                'BinarySearch',
                'Compare',
                'Copy',
                new Delete(),
                'DeleteFirst',
                new DeleteFrom(),
                'DeleteLast',
                'Disjoint',
                'Equals',
                'Fill',
                'Frequency',
                new IndexOf(),
                'IndexOfArray',
                'LastIndexOf',
                'LastIndexOfArray',
                'Max',
                'Min',
                'MisMatch',
                new Reverse(),
                'Rotate',
                'Shuffle',
                new Sort(),
                new SubArray(),
                new ArrayToArrayOfObjects(),
                new Insert(),
                new InsertLast(),
                new RemoveDuplicates(),
                new ArrayToObject(),
                new Join(),
            ],
            () => loadRarelyUsedFunctions(Namespaces.SYSTEM_ARRAY),
        );
    }
}
