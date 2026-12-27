import { SchemaType } from '../../../json/schema/type/SchemaType';
import { Namespaces } from '../../../namespaces/Namespaces';
import { NamespaceFunctionRepository } from '../NamespaceFunctionRepository';
import { loadRarelyUsedFunctions } from '../rare/RarelyUsed';
import { GenericMathFunction } from './GenericMathFunction';

/**
 * The System.Math functions. A name in place of a function marks one that the
 * apps barely call: its code is in rare/RarelyUsedFunctions.ts and loads on the
 * first find() of it.
 */
export class MathFunctionRepository extends NamespaceFunctionRepository {
    public constructor() {
        super(
            Namespaces.MATH,
            [
                new GenericMathFunction(
                    'Absolute',
                    (v) => Math.abs(v),
                    1,
                    SchemaType.INTEGER,
                    SchemaType.LONG,
                    SchemaType.FLOAT,
                    SchemaType.DOUBLE,
                ),
                new GenericMathFunction('ArcCosine', (v) => Math.acos(v)),
                new GenericMathFunction('ArcSine', (v) => Math.asin(v)),
                new GenericMathFunction('ArcTangent', (v) => Math.atan(v)),
                new GenericMathFunction('Ceiling', (v) => Math.ceil(v)),
                new GenericMathFunction('Cosine', (v) => Math.cos(v)),
                new GenericMathFunction('HyperbolicCosine', (v) => Math.cosh(v)),
                new GenericMathFunction('CubeRoot', (v) => Math.cbrt(v)),
                new GenericMathFunction('Exponential', (v) => Math.exp(v)),
                new GenericMathFunction('ExponentialMinus1', (v) => Math.expm1(v)),
                new GenericMathFunction('Floor', (v) => Math.floor(v)),
                new GenericMathFunction('LogNatural', (v) => Math.log(v)),
                new GenericMathFunction('Log10', (v) => Math.log10(v)),
                new GenericMathFunction(
                    'Round',
                    (v) => Math.round(v),
                    1,
                    SchemaType.INTEGER,
                    SchemaType.LONG,
                ),
                new GenericMathFunction('Sine', (v) => Math.sin(v)),
                new GenericMathFunction('HyperbolicSine', (v) => Math.sinh(v)),
                new GenericMathFunction('Tangent', (v) => Math.tan(v)),
                new GenericMathFunction('HyperbolicTangent', (v) => Math.tanh(v)),
                new GenericMathFunction('ToDegrees', (v) => v * (180 / Math.PI)),
                new GenericMathFunction('ToRadians', (v) => v * (Math.PI / 180)),
                new GenericMathFunction('SquareRoot', (v) => Math.sqrt(v)),
                new GenericMathFunction('ArcTangent2', (v1, v2) => Math.atan2(v1, v2!), 2),
                new GenericMathFunction('Power', (v1, v2) => Math.pow(v1, v2!), 2),
                'Add',
                'Hypotenuse',
                'Maximum',
                'Minimum',
                'Random',
                'RandomFloat',
                'RandomInt',
                'RandomLong',
                'RandomDouble',
            ],
            () => loadRarelyUsedFunctions(Namespaces.MATH),
        );
    }
}
