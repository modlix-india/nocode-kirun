import { Schema } from '../../../json/schema/Schema';
import { Parameter } from '../../../model/Parameter';
import { Namespaces } from '../../../namespaces/Namespaces';
import mapEntry from '../../../util/mapEntry';
import { MapUtil } from '../../../util/MapUtil';
import { Function } from '../../Function';
import { BinarySearch } from '../array/BinarySearch';
import { Compare } from '../array/Compare';
import { Copy } from '../array/Copy';
import { DeleteFirst } from '../array/DeleteFirst';
import { DeleteLast } from '../array/DeleteLast';
import { Disjoint } from '../array/Disjoint';
import { Equals } from '../array/Equals';
import { Fill } from '../array/Fill';
import { Frequency } from '../array/Frequency';
import { IndexOfArray } from '../array/IndexOfArray';
import { LastIndexOf } from '../array/LastIndexOf';
import { LastIndexOfArray } from '../array/LastIndexOfArray';
import { Max } from '../array/Max';
import { Min } from '../array/Min';
import { MisMatch } from '../array/MisMatch';
import { Rotate } from '../array/Rotate';
import { Shuffle } from '../array/Shuffle';
import { Add } from '../math/Add';
import { Hypotenuse } from '../math/Hypotenuse';
import { Maximum } from '../math/Maximum';
import { Minimum } from '../math/Minimum';
import { Random } from '../math/Random';
import { RandomAny } from '../math/RandomAny';
import { ObjectConvert } from '../object/ObjectConvert';
import { DeleteForGivenLength } from '../string/DeleteForGivenLength';
import { InsertAtGivenPosition } from '../string/InsertAtGivenPosition';
import { PostPad } from '../string/PostPad';
import { PrePad } from '../string/PrePad';
import { RegionMatches } from '../string/RegionMatches';
import { ReplaceAtGivenPosition } from '../string/ReplaceAtGivenPosition';
import { Reverse } from '../string/Reverse';
import { TrimTo } from '../string/TrimTo';

/**
 * The functions that the apps barely call, by namespace and name. The array,
 * string, math and object repositories name them and load this module with a
 * dynamic import on the first find() of one.
 *
 * What belongs here was chosen from the page definitions of the Modlix apps (826
 * pages, December 2026): a function is here when fewer than 10 pages call it and
 * it carries code of its own. One-line functions stay in the first load whatever
 * their use, because moving them saves nothing. To move a function, move its
 * line between this file and its repository, where its name stands in for it.
 */
export function createRarelyUsedFunctions(): Map<string, Map<string, Function>> {
    return new Map([
        [
            Namespaces.SYSTEM_ARRAY,
            MapUtil.ofArrayEntries(
                mapEntry(new BinarySearch()),
                mapEntry(new Compare()),
                mapEntry(new Copy()),
                mapEntry(new DeleteFirst()),
                mapEntry(new DeleteLast()),
                mapEntry(new Disjoint()),
                mapEntry(new Equals()),
                mapEntry(new Fill()),
                mapEntry(new Frequency()),
                mapEntry(new IndexOfArray()),
                mapEntry(new LastIndexOf()),
                mapEntry(new LastIndexOfArray()),
                mapEntry(new Max()),
                mapEntry(new Min()),
                mapEntry(new MisMatch()),
                mapEntry(new Rotate()),
                mapEntry(new Shuffle()),
            ),
        ],
        [
            Namespaces.STRING,
            MapUtil.ofArrayEntries(
                mapEntry(new DeleteForGivenLength()),
                mapEntry(new InsertAtGivenPosition()),
                mapEntry(new PostPad()),
                mapEntry(new PrePad()),
                mapEntry(new RegionMatches()),
                mapEntry(new ReplaceAtGivenPosition()),
                mapEntry(new Reverse()),
                mapEntry(new TrimTo()),
            ),
        ],
        [
            Namespaces.MATH,
            MapUtil.ofArrayEntries(
                mapEntry(new Add()),
                mapEntry(new Hypotenuse()),
                mapEntry(new Maximum()),
                mapEntry(new Minimum()),
                mapEntry(new Random()),
                mapEntry(
                    new RandomAny(
                        'RandomFloat',
                        Parameter.of(
                            RandomAny.MIN_VALUE,
                            Schema.ofFloat(RandomAny.MIN_VALUE).setDefaultValue(0),
                        ),
                        Parameter.of(
                            RandomAny.MAX_VALUE,
                            Schema.ofFloat(RandomAny.MAX_VALUE).setDefaultValue(2147483647),
                        ),
                        Schema.ofFloat(RandomAny.VALUE),
                        (min, max) => Math.random() * (max - min) + min,
                    ),
                ),
                mapEntry(
                    new RandomAny(
                        'RandomInt',
                        Parameter.of(
                            RandomAny.MIN_VALUE,
                            Schema.ofInteger(RandomAny.MIN_VALUE).setDefaultValue(0),
                        ),
                        Parameter.of(
                            RandomAny.MAX_VALUE,
                            Schema.ofInteger(RandomAny.MAX_VALUE).setDefaultValue(2147483647),
                        ),
                        Schema.ofInteger(RandomAny.VALUE),
                        (min, max) => Math.round(Math.random() * (max - min) + min),
                    ),
                ),
                mapEntry(
                    new RandomAny(
                        'RandomLong',
                        Parameter.of(
                            RandomAny.MIN_VALUE,
                            Schema.ofLong(RandomAny.MIN_VALUE).setDefaultValue(0),
                        ),
                        Parameter.of(
                            RandomAny.MAX_VALUE,
                            Schema.ofLong(RandomAny.MAX_VALUE).setDefaultValue(
                                Number.MAX_SAFE_INTEGER,
                            ),
                        ),
                        Schema.ofLong(RandomAny.VALUE),
                        (min, max) => Math.round(Math.random() * (max - min) + min),
                    ),
                ),
                mapEntry(
                    new RandomAny(
                        'RandomDouble',
                        Parameter.of(
                            RandomAny.MIN_VALUE,
                            Schema.ofDouble(RandomAny.MIN_VALUE).setDefaultValue(0),
                        ),
                        Parameter.of(
                            RandomAny.MAX_VALUE,
                            Schema.ofDouble(RandomAny.MAX_VALUE).setDefaultValue(Number.MAX_VALUE),
                        ),
                        Schema.ofDouble(RandomAny.VALUE),
                        (min, max) => Math.random() * (max - min) + min,
                    ),
                ),
            ),
        ],
        [Namespaces.SYSTEM_OBJECT, MapUtil.ofArrayEntries(mapEntry(new ObjectConvert()))],
    ]);
}
