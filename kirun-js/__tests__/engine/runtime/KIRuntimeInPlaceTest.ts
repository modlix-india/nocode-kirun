import {
    ContextElement,
    FunctionDefinition,
    FunctionExecutionParameters,
    KIRunFunctionRepository,
    KIRunSchemaRepository,
    KIRuntime,
    Schema,
    SchemaType,
    TokenValueExtractor,
} from '../../../src';
import { AbstractArrayFunction } from '../../../src/engine/function/system/array/AbstractArrayFunction';

/**
 * The opt-in `inPlace` flag (runtime/InPlace.ts): with it a step changes the value at a plain
 * Context path instead of a copy; in every other case the step behaves exactly as without it.
 */

const VALUE = (value: any) => ({ one: { key: 'one', type: 'VALUE', value } });
const EXPR = (expression: string) => ({ one: { key: 'one', type: 'EXPRESSION', expression } });

type Params = Record<string, any>;

function step(
    statementName: string,
    namespace: string,
    name: string,
    parameterMap: Params,
    dependentStatements?: string[],
): any {
    const s: any = { statementName, namespace, name, parameterMap };
    if (dependentStatements)
        s.dependentStatements = Object.fromEntries(dependentStatements.map((d) => [d, true]));
    return s;
}

function definition(steps: any[], parameters: Params = {}): FunctionDefinition {
    return FunctionDefinition.from({
        name: 'inPlaceTest',
        namespace: 'Test',
        parameters,
        steps: Object.fromEntries(steps.map((s) => [s.statementName, s])),
    });
}

class PageExtractor extends TokenValueExtractor {
    public constructor(private readonly store: any) {
        super();
    }

    protected getValueInternal(token: string): any {
        return this.retrieveElementFrom(token, TokenValueExtractor.splitPath(token), 1, this.store);
    }

    public getPrefix(): string {
        return 'Page.';
    }

    public getStore(): any {
        return this.store;
    }
}

interface Run {
    fep: FunctionExecutionParameters;
    context: Map<string, ContextElement>;
    steps: Map<string, Map<string, Map<string, any>>>;
}

async function run(
    fd: FunctionDefinition,
    context: Record<string, any> = {},
    args: Record<string, any> = {},
    page?: any,
): Promise<Run> {
    const ctx = new Map<string, ContextElement>(
        Object.entries(context).map(([k, v]) => [k, new ContextElement(Schema.ofAny(k), v)]),
    );
    const fep = new FunctionExecutionParameters(
        new KIRunFunctionRepository(),
        new KIRunSchemaRepository(),
    )
        .setArguments(new Map(Object.entries(args)))
        .setContext(ctx);
    if (page !== undefined) fep.addTokenValueExtractor(new PageExtractor(page));

    await new KIRuntime(fd).execute(fep);
    return { fep, context: ctx, steps: fep.getSteps()! };
}

async function errorOf(p: Promise<any>): Promise<string> {
    try {
        await p;
    } catch (e: any) {
        return e.message;
    }
    throw new Error('Expected the run to fail');
}

const ctxValue = (r: Run, key: string) => r.context.get(key)!.getElement();
const output = (r: Run, stepName: string, param: string) =>
    r.steps.get(stepName)!.get('output')!.get(param);

// ---------------------------------------------------------------------------------------------
// Every function with the flag: flag off is today's behaviour, flag on changes the Context value.
// ---------------------------------------------------------------------------------------------

interface Case {
    fn: string;
    namespace?: string;
    out?: string;
    initial: () => any;
    params: Params;
    expected: any;
    // Shuffle has no fixed result; compare sorted.
    normalize?: (v: any) => any;
}

const ARRAY_NS = 'System.Array';

const CASES: Case[] = [
    { fn: 'AddFirst', initial: () => [1, 2, 3], params: { element: VALUE(0) }, expected: [0, 1, 2, 3] },
    { fn: 'InsertLast', initial: () => [1, 2, 3], params: { element: VALUE(4) }, expected: [1, 2, 3, 4] },
    {
        fn: 'Insert',
        initial: () => [1, 2, 3],
        params: { offset: VALUE(1), element: VALUE(9) },
        expected: [1, 9, 2, 3],
    },
    { fn: 'Delete', initial: () => [1, 2, 3, 2], params: { element: VALUE(2) }, expected: [1, 3] },
    { fn: 'DeleteFirst', initial: () => [1, 2, 3], params: {}, expected: [2, 3] },
    { fn: 'DeleteLast', initial: () => [1, 2, 3], params: {}, expected: [1, 2] },
    {
        fn: 'DeleteFrom',
        initial: () => [1, 2, 3, 4],
        params: { srcFrom: VALUE(1), length: VALUE(2) },
        expected: [1, 4],
    },
    {
        fn: 'Concatenate',
        initial: () => [1, 2],
        params: { secondSource: VALUE([3, 4]) },
        expected: [1, 2, 3, 4],
    },
    { fn: 'Sort', initial: () => [3, 1, 2], params: {}, expected: [1, 2, 3] },
    { fn: 'Reverse', initial: () => [1, 2, 3], params: {}, expected: [3, 2, 1] },
    {
        fn: 'Fill',
        initial: () => [1, 2, 3],
        params: { srcFrom: VALUE(1), element: VALUE(7) },
        expected: [1, 7, 7],
    },
    { fn: 'Rotate', initial: () => [1, 2, 3, 4], params: { rotateLength: VALUE(1) }, expected: [2, 3, 4, 1] },
    {
        fn: 'Shuffle',
        initial: () => [5, 1, 4, 2, 3],
        params: {},
        expected: [1, 2, 3, 4, 5],
        normalize: (v: any[]) => [...v].sort((a, b) => a - b),
    },
    {
        fn: 'RemoveDuplicates',
        initial: () => [1, 2, 2, 3, 1],
        params: {},
        expected: [1, 2, 3],
    },
    {
        fn: 'ObjectPutValue',
        namespace: 'System.Object',
        out: 'value',
        initial: () => ({ a: 1, n: { x: 1 } }),
        params: { key: VALUE('Data.n.y'), value: VALUE(2) },
        expected: { a: 1, n: { x: 1, y: 2 } },
    },
    {
        fn: 'ObjectDeleteKey',
        namespace: 'System.Object',
        out: 'value',
        initial: () => ({ a: 1, b: 2 }),
        params: { key: VALUE('a') },
        expected: { b: 2 },
    },
];

function caseDefinition(c: Case, inPlace: boolean | undefined, source = 'Context.target'): FunctionDefinition {
    const params: Params = { source: EXPR(source), ...c.params };
    if (inPlace !== undefined) params.inPlace = VALUE(inPlace);
    return definition([step('x', c.namespace ?? ARRAY_NS, c.fn, params)]);
}

describe('inPlace: every function', () => {
    test('the 16 functions, and only they, declare inPlace (BOOLEAN, default false)', async () => {
        const repo = new KIRunFunctionRepository();
        for (const c of CASES) {
            const fun = await repo.find(c.namespace ?? ARRAY_NS, c.fn);
            const p = fun!.getSignature().getParameters().get('inPlace');
            expect(p).toBeDefined();
            expect(p!.getSchema().getType()?.contains(SchemaType.BOOLEAN)).toBe(true);
            expect(p!.getSchema().getDefaultValue()).toBe(false);
        }
        expect(AbstractArrayFunction.PARAMETER_BOOLEAN_IN_PLACE.getParameterName()).toBe('inPlace');

        const withFlag: string[] = [];
        // Every function the system repository lists. (ValidateSchema is listed as
        // System.Object.ValidateSchema but registered under System, so it is not found here.)
        const all = await repo.filter('');
        expect(all.length).toBeGreaterThan(100);
        for (const name of all) {
            const dot = name.lastIndexOf('.');
            const fun = await repo.find(name.substring(0, dot), name.substring(dot + 1));
            if (fun?.getSignature().getParameters().has('inPlace')) withFlag.push(name);
        }
        const validateSchema = await repo.find('System', 'ValidateSchema');
        expect(validateSchema!.getSignature().getParameters().has('inPlace')).toBe(false);
        expect(withFlag.sort()).toEqual(
            CASES.map((c) => `${c.namespace ?? ARRAY_NS}.${c.fn}`).sort(),
        );
    });

    for (const c of CASES) {
        const norm = c.normalize ?? ((v: any) => v);
        const outName = c.out ?? 'result';

        test(`${c.fn}: flag off (absent and false) leaves the Context value and returns a new value`, async () => {
            for (const flag of [undefined, false]) {
                const initial = c.initial();
                const snapshot = JSON.parse(JSON.stringify(initial));
                const r = await run(caseDefinition(c, flag), { target: initial });

                expect(ctxValue(r, 'target')).toBe(initial);
                expect(initial).toEqual(snapshot);
                const result = output(r, 'x', outName);
                expect(result).not.toBe(initial);
                expect(norm(result)).toEqual(c.expected);
            }
        });

        test(`${c.fn}: flag on changes the Context value; the step result is the same reference`, async () => {
            const initial = c.initial();
            const snapshot = JSON.parse(JSON.stringify(initial));
            const r = await run(caseDefinition(c, true), { target: initial });

            const value = ctxValue(r, 'target');
            expect(norm(value)).toEqual(c.expected);
            expect(output(r, 'x', outName)).toBe(value);
            // The object given to the Context from outside the run is never changed.
            expect(initial).toEqual(snapshot);
        });
    }

    test('flag on: a second step changes the copy the first one made (same reference)', async () => {
        const fd = definition([
            step('a', ARRAY_NS, 'InsertLast', {
                source: EXPR('Context.list'),
                element: VALUE(4),
                inPlace: VALUE(true),
            }),
            step('b', ARRAY_NS, 'InsertLast', {
                source: EXPR('Context.list'),
                element: VALUE(5),
                inPlace: VALUE(true),
            }, ['Steps.a.output']),
        ]);
        const r = await run(fd, { list: [1, 2, 3] });
        expect(ctxValue(r, 'list')).toEqual([1, 2, 3, 4, 5]);
        expect(output(r, 'a', 'result')).toBe(ctxValue(r, 'list'));
        expect(output(r, 'b', 'result')).toBe(ctxValue(r, 'list'));
    });

    test('flag on: a nested Context path and an index path', async () => {
        const fd = definition([
            step('a', ARRAY_NS, 'InsertLast', {
                source: EXPR('Context.obj.items'),
                element: VALUE('z'),
                inPlace: VALUE(true),
            }),
            step('b', ARRAY_NS, 'DeleteFirst', {
                source: EXPR('Context.grid[1]'),
                inPlace: VALUE(true),
            }),
        ]);
        const obj = { items: ['x'], other: 1 };
        const grid = [[1], [2, 3]];
        const r = await run(fd, { obj, grid });

        expect(ctxValue(r, 'obj')).toEqual({ items: ['x', 'z'], other: 1 });
        expect(output(r, 'a', 'result')).toBe(ctxValue(r, 'obj').items);
        expect(ctxValue(r, 'grid')).toEqual([[1], [3]]);
        expect(output(r, 'b', 'result')).toBe(ctxValue(r, 'grid')[1]);
        // Outside objects untouched, including the containers above the changed value.
        expect(obj).toEqual({ items: ['x'], other: 1 });
        expect(grid).toEqual([[1], [2, 3]]);
    });

    test('flag on: ObjectPutValue creates missing containers and copies the shared ones it walks', async () => {
        const shared = { deep: { k: 1 } };
        const fd = definition([
            step('a', 'System.Object', 'ObjectPutValue', {
                source: EXPR('Context.o'),
                key: VALUE('Data.s.deep.k2'),
                value: VALUE(2),
                inPlace: VALUE(true),
            }),
            step('b', 'System.Object', 'ObjectPutValue', {
                source: EXPR('Context.o'),
                key: VALUE('Data.fresh.list[1]'),
                value: VALUE('v'),
                inPlace: VALUE(true),
            }, ['Steps.a.output']),
        ]);
        const r = await run(fd, { o: { s: shared } });
        expect(ctxValue(r, 'o')).toEqual({ s: { deep: { k: 1, k2: 2 } }, fresh: { list: [undefined, 'v'] } });
        expect(output(r, 'b', 'value')).toBe(ctxValue(r, 'o'));
        expect(shared).toEqual({ deep: { k: 1 } });
    });

    test('flag on: ObjectDeleteKey also changes an array in place, like flag off would copy it', async () => {
        const def = (inPlace: boolean) =>
            definition([
                step('x', 'System.Object', 'ObjectDeleteKey', {
                    source: EXPR('Context.arr'),
                    key: VALUE('1'),
                    inPlace: VALUE(inPlace),
                }),
            ]);
        const off = await run(def(false), { arr: [1, 2, 3] });
        const original = [1, 2, 3];
        const on = await run(def(true), { arr: original });
        expect(ctxValue(on, 'arr')).toEqual(output(off, 'x', 'value'));
        expect(output(on, 'x', 'value')).toBe(ctxValue(on, 'arr'));
        expect(original).toEqual([1, 2, 3]);
    });

    test('flag on: Concatenate of an array with itself doubles it', async () => {
        const fd = definition([
            step('a', ARRAY_NS, 'InsertLast', {
                source: EXPR('Context.list'),
                element: VALUE(3),
                inPlace: VALUE(true),
            }),
            step('b', ARRAY_NS, 'Concatenate', {
                source: EXPR('Context.list'),
                secondSource: EXPR('Context.list'),
                inPlace: VALUE(true),
            }, ['Steps.a.output']),
        ]);
        const r = await run(fd, { list: [1, 2] });
        expect(ctxValue(r, 'list')).toEqual([1, 2, 3, 1, 2, 3]);
    });
});

// ---------------------------------------------------------------------------------------------
// Fallbacks: everything that is not a plain Context path to a value of the right type.
// ---------------------------------------------------------------------------------------------

describe('inPlace: falls back to today when it does not apply', () => {
    const insertLast = (source: string, inPlace: boolean, withArg = false) =>
        definition(
            [
                step('x', ARRAY_NS, 'InsertLast', {
                    source: EXPR(source),
                    element: VALUE(9),
                    inPlace: VALUE(inPlace),
                }),
            ],
            withArg
                ? { arr: { parameterName: 'arr', schema: { type: ['ARRAY'], version: 1 } } }
                : {},
        );

    test('Arguments.x', async () => {
        for (const flag of [false, true]) {
            const arr = [1, 2];
            const r = await run(insertLast('Arguments.arr', flag, true), {}, { arr });
            expect(arr).toEqual([1, 2]);
            expect(output(r, 'x', 'result')).toEqual([1, 2, 9]);
            expect(output(r, 'x', 'result')).not.toBe(arr);
        }
    });

    test('Page.x (the page store is never changed in place)', async () => {
        for (const flag of [false, true]) {
            const page = { list: [1, 2] };
            const r = await run(insertLast('Page.list', flag), {}, {}, page);
            expect(page.list).toEqual([1, 2]);
            expect(output(r, 'x', 'result')).toEqual([1, 2, 9]);
            expect(output(r, 'x', 'result')).not.toBe(page.list);
        }
    });

    test.each([
        ['computed index', 'Context.a[Context.i]', { a: [[1, 2]], i: 0 }, 'a'],
        // `Context.x ?? []` does not parse (no [] literal in KIRun expressions), so `??` is tested
        // with a path on the right.
        ['?? fallback', 'Context.x ?? Context.y', { x: [1, 2], y: [3] }, 'x'],
        ['surrounding spaces still apply', '  Context.x  ', { x: [1, 2] }, null],
    ])('%s', async (_label, source, context: any, unchangedKey) => {
        const snapshot = JSON.parse(JSON.stringify(context));
        const off = await run(insertLast(source, false), JSON.parse(JSON.stringify(context)));
        const on = await run(insertLast(source, true), context);

        expect(output(on, 'x', 'result')).toEqual(output(off, 'x', 'result'));
        if (unchangedKey) {
            expect(ctxValue(on, unchangedKey)).toEqual(snapshot[unchangedKey]);
            expect(output(on, 'x', 'result')).not.toBe(ctxValue(on, unchangedKey));
        } else {
            // A plain path with spaces around it is still a plain path.
            expect(output(on, 'x', 'result')).toBe(ctxValue(on, 'x'));
        }
    });

    test('missing path: same error as without the flag', async () => {
        const off = await errorOf(run(insertLast('Context.list.missing', false), { list: { a: 1 } }));
        const on = await errorOf(run(insertLast('Context.list.missing', true), { list: { a: 1 } }));
        expect(on).toBe(off);

        const offNoKey = await errorOf(run(insertLast('Context.nothing', false), {}));
        const onNoKey = await errorOf(run(insertLast('Context.nothing', true), {}));
        expect(onNoKey).toBe(offNoKey);
    });

    test('wrong type: same error as without the flag', async () => {
        const off = await errorOf(run(insertLast('Context.s', false), { s: 'text' }));
        const on = await errorOf(run(insertLast('Context.s', true), { s: 'text' }));
        expect(on).toBe(off);

        const objectAsArray = { a: 1 };
        const offObj = await errorOf(run(insertLast('Context.o', false), { o: { a: 1 } }));
        const onObj = await errorOf(run(insertLast('Context.o', true), { o: objectAsArray }));
        expect(onObj).toBe(offObj);
        expect(objectAsArray).toEqual({ a: 1 });
    });

    test('ObjectPutValue on an array falls back (same error as today)', async () => {
        const put = (inPlace: boolean) =>
            definition([
                step('x', 'System.Object', 'ObjectPutValue', {
                    source: EXPR('Context.arr'),
                    key: VALUE('Data.a'),
                    value: VALUE(1),
                    inPlace: VALUE(inPlace),
                }),
            ]);
        const arr = [1];
        const off = await errorOf(run(put(false), { arr: [1] }));
        const on = await errorOf(run(put(true), { arr }));
        expect(on).toBe(off);
        expect(arr).toEqual([1]);
    });

    test('source with two references falls back', async () => {
        const fd = definition([
            step('x', ARRAY_NS, 'InsertLast', {
                source: {
                    one: { key: 'one', type: 'EXPRESSION', expression: 'Context.list', order: 1 },
                    two: { key: 'two', type: 'EXPRESSION', expression: 'Context.list', order: 2 },
                },
                element: VALUE(9),
                inPlace: VALUE(true),
            }),
        ]);
        const list = [1];
        const r = await run(fd, { list });
        expect(list).toEqual([1]);
        expect(ctxValue(r, 'list')).toBe(list);
        expect(output(r, 'x', 'result')).toEqual([1, 9]);
    });
});

// ---------------------------------------------------------------------------------------------
// All or nothing, and ownership.
// ---------------------------------------------------------------------------------------------

describe('inPlace: failures and ownership', () => {
    test.each([
        ['Insert with a bad offset', 'Insert', { offset: VALUE(10), element: VALUE(1) }],
        ['DeleteFrom out of range', 'DeleteFrom', { srcFrom: VALUE(5) }],
        ['Reverse with a bad length', 'Reverse', { srcFrom: VALUE(1), length: VALUE(9) }],
        ['Fill with a negative start', 'Fill', { srcFrom: VALUE(-1), element: VALUE(1) }],
        ['RemoveDuplicates out of range', 'RemoveDuplicates', { srcFrom: VALUE(2), length: VALUE(5) }],
        ['Sort out of range', 'Sort', { findFrom: VALUE(7) }],
    ])('%s leaves the value untouched and throws the same message', async (_l, fn, params) => {
        const def = (inPlace: boolean) =>
            definition([
                step('first', ARRAY_NS, 'InsertLast', {
                    source: EXPR('Context.list'),
                    element: VALUE(4),
                    inPlace: VALUE(true),
                }),
                step('x', ARRAY_NS, fn, {
                    source: EXPR('Context.list'),
                    ...params,
                    inPlace: VALUE(inPlace),
                }, ['Steps.first.output']),
            ]);

        const offMessage = await errorOf(run(def(false), { list: [1, 2, 3] }));

        // The first step makes the list owned, so the failing step would change it directly.
        const original = [1, 2, 3];
        const fd = def(true);
        const fep = new FunctionExecutionParameters(
            new KIRunFunctionRepository(),
            new KIRunSchemaRepository(),
        ).setContext(new Map([['list', new ContextElement(Schema.ofAny('list'), original)]]));
        const onMessage = await errorOf(new KIRuntime(fd).execute(fep));

        expect(onMessage).toBe(offMessage);
        expect(fep.getContext()!.get('list')!.getElement()).toEqual([1, 2, 3, 4]);
        expect(original).toEqual([1, 2, 3]);
    });

    test('a failing first in-place step leaves the value and the outside array as they were', async () => {
        const original = [1, 2, 3];
        const fd = definition([
            step('x', ARRAY_NS, 'Insert', {
                source: EXPR('Context.list'),
                offset: VALUE(10),
                element: VALUE(1),
                inPlace: VALUE(true),
            }),
        ]);
        const ctx = new Map([['list', new ContextElement(Schema.ofAny('list'), original)]]);
        await errorOf(
            new KIRuntime(fd).execute(
                new FunctionExecutionParameters(
                    new KIRunFunctionRepository(),
                    new KIRunSchemaRepository(),
                ).setContext(ctx),
            ),
        );
        expect(ctx.get('list')!.getElement()).toEqual([1, 2, 3]);
        expect(original).toEqual([1, 2, 3]);
    });

    test('independent in-place steps on the same path in one wave all apply', async () => {
        const fd = definition([
            step('a', ARRAY_NS, 'InsertLast', {
                source: EXPR('Context.list'),
                element: VALUE('a'),
                inPlace: VALUE(true),
            }),
            step('b', ARRAY_NS, 'InsertLast', {
                source: EXPR('Context.list'),
                element: VALUE('b'),
                inPlace: VALUE(true),
            }),
        ]);
        const original: string[] = [];
        const r = await run(fd, { list: original });
        expect([...ctxValue(r, 'list')].sort()).toEqual(['a', 'b']);
        expect(original).toEqual([]);
    });

    test('ObjectPutValue with a bad nested key leaves the object untouched', async () => {
        const def = (inPlace: boolean) =>
            definition([
                step('first', 'System.Object', 'ObjectPutValue', {
                    source: EXPR('Context.o'),
                    key: VALUE('Data.made'),
                    value: VALUE(1),
                    inPlace: VALUE(true),
                }),
                step('x', 'System.Object', 'ObjectPutValue', {
                    source: EXPR('Context.o'),
                    // `n` gets created, then `s` is a string: fails after the first container.
                    key: VALUE('Data.n.m.s.deeper'),
                    value: VALUE(1),
                    inPlace: VALUE(inPlace),
                }, ['Steps.first.output']),
                step('y', 'System.Object', 'ObjectPutValue', {
                    source: EXPR('Context.o'),
                    key: VALUE('Data.str.inner'),
                    value: VALUE(1),
                    inPlace: VALUE(inPlace),
                }, ['Steps.x.output']),
            ]);

        // `x` succeeds (it creates n.m.s); `y` walks into a string and fails.
        const offMessage = await errorOf(run(def(false), { o: { str: 'abc' } }));
        const outside = { str: 'abc' };
        const fep = new FunctionExecutionParameters(
            new KIRunFunctionRepository(),
            new KIRunSchemaRepository(),
        ).setContext(new Map([['o', new ContextElement(Schema.ofAny('o'), outside)]]));
        const onMessage = await errorOf(new KIRuntime(def(true)).execute(fep));

        expect(onMessage).toBe(offMessage);
        expect(onMessage).toContain('Expected an object but found abc');
        expect(fep.getContext()!.get('o')!.getElement()).toEqual({
            str: 'abc',
            made: 1,
            n: { m: { s: { deeper: 1 } } },
        });
        expect(outside).toEqual({ str: 'abc' });
    });

    test('a Context value set from Arguments: the outside object is untouched', async () => {
        const fd = definition(
            [
                step('create', 'System.Context', 'Create', {
                    name: VALUE('list'),
                    schema: VALUE({ type: 'ARRAY', defaultValue: [] }),
                }),
                step('set', 'System.Context', 'Set', {
                    name: VALUE('Context.list'),
                    value: EXPR('Arguments.ext'),
                }, ['Steps.create.output']),
                step('ins', ARRAY_NS, 'InsertLast', {
                    source: EXPR('Context.list'),
                    element: VALUE('new'),
                    inPlace: VALUE(true),
                }, ['Steps.set.output']),
                step('ins2', ARRAY_NS, 'AddFirst', {
                    source: EXPR('Context.list'),
                    element: VALUE('first'),
                    inPlace: VALUE(true),
                }, ['Steps.ins.output']),
            ],
            { ext: { parameterName: 'ext', schema: { type: ['ARRAY'], version: 1 } } },
        );
        const ext = ['a', 'b'];
        const fep = new FunctionExecutionParameters(
            new KIRunFunctionRepository(),
            new KIRunSchemaRepository(),
        ).setArguments(new Map([['ext', ext]]));
        await new KIRuntime(fd).execute(fep);

        expect(ext).toEqual(['a', 'b']);
        const list = fep.getContext()!.get('list')!.getElement();
        expect(list).toEqual(['first', 'a', 'b', 'new']);
        expect(fep.getSteps()!.get('ins2')!.get('output')!.get('result')).toBe(list);
    });

    test('a Context element created from a schema default never changes the schema', async () => {
        const fdJson = (inPlace: boolean) =>
            definition([
                step('create', 'System.Context', 'Create', {
                    name: VALUE('list'),
                    schema: VALUE({ type: 'ARRAY', defaultValue: [1] }),
                }),
                step('ins', ARRAY_NS, 'InsertLast', {
                    source: EXPR('Context.list'),
                    element: VALUE(2),
                    inPlace: VALUE(inPlace),
                }, ['Steps.create.output']),
            ]);
        const fd = fdJson(true);
        const r1 = await run(fd);
        const r2 = await run(fd);
        expect(ctxValue(r1, 'list')).toEqual([1, 2]);
        expect(ctxValue(r2, 'list')).toEqual([1, 2]);
    });

    test('a child function gets its own ownership: the parent value it receives is copied', async () => {
        const child = FunctionDefinition.from({
            name: 'child',
            namespace: 'Test',
            parameters: { arr: { parameterName: 'arr', schema: { type: ['ARRAY'], version: 1 } } },
            events: {
                output: {
                    name: 'output',
                    parameters: { result: { name: 'result', type: 'ARRAY' } },
                },
            },
            steps: {
                create: step('create', 'System.Context', 'Create', {
                    name: VALUE('c'),
                    schema: VALUE({ type: 'ARRAY' }),
                }),
                set: step('set', 'System.Context', 'Set', {
                    name: VALUE('Context.c'),
                    value: EXPR('Arguments.arr'),
                }, ['Steps.create.output']),
                ins: step('ins', ARRAY_NS, 'InsertLast', {
                    source: EXPR('Context.c'),
                    element: VALUE('child'),
                    inPlace: VALUE(true),
                }, ['Steps.set.output']),
                out: step('out', 'System', 'GenerateEvent', {
                    eventName: VALUE('output'),
                    results: {
                        one: {
                            key: 'one',
                            type: 'VALUE',
                            value: { name: 'result', value: { isExpression: true, value: 'Steps.ins.output.result' } },
                        },
                    },
                }, ['Steps.ins.output']),
            },
        });

        const parentFd = definition([
            step('first', ARRAY_NS, 'InsertLast', {
                source: EXPR('Context.list'),
                element: VALUE('parent'),
                inPlace: VALUE(true),
            }),
            step('call', 'Test', 'child', { arr: EXPR('Context.list') }, ['Steps.first.output']),
        ]);

        const childRuntime = new KIRuntime(child);
        const repo = new KIRunFunctionRepository();
        const fRepo = {
            find: async (ns: string, name: string) =>
                ns === 'Test' && name === 'child' ? childRuntime : repo.find(ns, name),
            filter: async (name: string) => repo.filter(name),
        };
        const fep = new FunctionExecutionParameters(fRepo as any, new KIRunSchemaRepository())
            .setContext(new Map([['list', new ContextElement(Schema.ofAny('list'), [])]]));
        await new KIRuntime(parentFd).execute(fep);

        // The parent's owned list was handed to the child, which does not own it: it copied.
        expect(fep.getContext()!.get('list')!.getElement()).toEqual(['parent']);
        expect(fep.getSteps()!.get('call')!.get('output')!.get('result')).toEqual([
            'parent',
            'child',
        ]);
    });
});

// ---------------------------------------------------------------------------------------------
// Loops.
// ---------------------------------------------------------------------------------------------

describe('inPlace: loops', () => {
    test('ForEachLoop over an array that grows inside the loop ends after the original items', async () => {
        const fd = definition([
            step('loop', 'System.Loop', 'ForEachLoop', { source: EXPR('Context.list') }),
            step('ins', ARRAY_NS, 'InsertLast', {
                source: EXPR('Context.list'),
                element: EXPR('Steps.loop.iteration.each'),
                inPlace: VALUE(true),
            }),
        ]);
        const r = await run(fd, { list: [1, 2, 3] });
        expect(ctxValue(r, 'list')).toEqual([1, 2, 3, 1, 2, 3]);
        expect(output(r, 'loop', 'value')).toBe(3);
    });

    // InsertLast into Context.list inside a CountLoop; `withSet` adds the
    // `Context.Set(Context.list = Steps.ins.output.result)` step that flag-off loops need.
    const builder = (count: number, inPlace: boolean, withSet: boolean) =>
        definition([
            step('loop', 'System.Loop', 'CountLoop', { count: VALUE(count) }),
            step('ins', ARRAY_NS, 'InsertLast', {
                source: EXPR('Context.list'),
                element: EXPR('Steps.loop.iteration.index'),
                inPlace: VALUE(inPlace),
            }),
            ...(withSet
                ? [
                      step('set', 'System.Context', 'Set', {
                          name: VALUE('Context.list'),
                          value: EXPR('Steps.ins.output.result'),
                      }),
                  ]
                : []),
        ]);

    const timed = async (fd: FunctionDefinition) => {
        const start = Date.now();
        const r = await run(fd, { list: [] });
        return { r, ms: Date.now() - start };
    };

    test('building 5,000 items in place is fast; flag off is quadratic', async () => {
        const N = 5000;
        const OFF_N = 600; // flag off is O(n^2): 5,000 items take minutes.

        const on = await timed(builder(N, true, false));
        const onWithSet = await timed(builder(N, true, true));
        const off = await timed(builder(OFF_N, false, true));

        expect(ctxValue(on.r, 'list')).toEqual(Array.from({ length: N }, (_, i) => i));
        expect(ctxValue(onWithSet.r, 'list')).toEqual(Array.from({ length: N }, (_, i) => i));
        expect(ctxValue(off.r, 'list')).toEqual(Array.from({ length: OFF_N }, (_, i) => i));

        // eslint-disable-next-line no-console
        console.log(
            `inPlace: ${N} items ${on.ms} ms (with the redundant Context.Set ${onWithSet.ms} ms); ` +
                `flag off: ${OFF_N} items ${off.ms} ms`,
        );

        // Sanity bounds only, generous for slow machines.
        expect(on.ms).toBeLessThan(3000);
        expect(onWithSet.ms).toBeLessThan(20000);
        // Eight times the items in place still beats flag off.
        expect(on.ms).toBeLessThan(off.ms);
    }, 120000);
});
