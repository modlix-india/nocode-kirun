import {
    FunctionDefinition,
    FunctionExecutionParameters,
    KIRunFunctionRepository,
    KIRunSchemaRepository,
    KIRuntime,
    Namespaces,
    loadDateLibrary,
} from '../../../src';
import { Function } from '../../../src/engine/function/Function';
import { DATE_FUNCTION_NAMES } from '../../../src/engine/function/system/date/DateFunctionNames';
import { LazyFunctions } from '../../../src/engine/function/system/LazyFunctions';

// Count how often the lazily loaded code is actually brought in.
let mockLuxonLoads = 0;
let mockDateLoads = 0;
let mockRareLoads = 0;

jest.mock('luxon', () => {
    mockLuxonLoads++;
    return jest.requireActual('luxon');
});

jest.mock('../../../src/engine/function/system/date/DateFunctions', () => {
    mockDateLoads++;
    return jest.requireActual('../../../src/engine/function/system/date/DateFunctions');
});

jest.mock('../../../src/engine/function/system/rare/RarelyUsedFunctions', () => {
    mockRareLoads++;
    return jest.requireActual('../../../src/engine/function/system/rare/RarelyUsedFunctions');
});

function split(fullName: string): [string, string] {
    const dot = fullName.lastIndexOf('.');
    return [fullName.substring(0, dot), fullName.substring(dot + 1)];
}

describe('lazily loaded system functions', () => {
    // The order of these tests matters: the first ones check that nothing has loaded yet.

    test('listing and common functions load neither the date code nor the rare functions', async () => {
        const repo = new KIRunFunctionRepository();

        const all = await repo.filter('');
        expect(all.length).toBeGreaterThan(150);
        expect(await repo.filter('GetCurrentTimestamp')).toStrictEqual([
            'System.Date.GetCurrentTimestamp',
        ]);
        expect(await repo.filter('BinarySearch')).toStrictEqual(['System.Array.BinarySearch']);

        expect(await repo.find(Namespaces.SYSTEM, 'If')).toBeDefined();
        expect(await repo.find(Namespaces.SYSTEM_ARRAY, 'InsertLast')).toBeDefined();
        expect(await repo.find(Namespaces.STRING, 'Replace')).toBeDefined();
        expect(await repo.find(Namespaces.MATH, 'Floor')).toBeDefined();
        expect(await repo.find(Namespaces.SYSTEM_OBJECT, 'ObjectEntries')).toBeDefined();

        // A name nobody has does not trigger a load either.
        expect(await repo.find(Namespaces.DATE, 'NoSuchFunction')).toBeUndefined();
        expect(await repo.find(Namespaces.SYSTEM_ARRAY, 'NoSuchFunction')).toBeUndefined();

        expect(mockLuxonLoads).toBe(0);
        expect(mockDateLoads).toBe(0);
        expect(mockRareLoads).toBe(0);
    });

    test('a rarely used function loads the rare functions once, and not the date code', async () => {
        const repo = new KIRunFunctionRepository();

        const [search, pad, add, convert] = await Promise.all([
            repo.find(Namespaces.SYSTEM_ARRAY, 'BinarySearch'),
            repo.find(Namespaces.STRING, 'PrePad'),
            repo.find(Namespaces.MATH, 'Add'),
            repo.find(Namespaces.SYSTEM_OBJECT, 'ObjectConvert'),
        ]);

        expect(search!.getSignature().getFullName()).toBe('System.Array.BinarySearch');
        expect(pad!.getSignature().getFullName()).toBe('System.String.PrePad');
        expect(add!.getSignature().getFullName()).toBe('System.Math.Add');
        expect(convert!.getSignature().getFullName()).toBe('System.Object.ObjectConvert');

        // A second repository shares the same load and the same function objects.
        expect(await new KIRunFunctionRepository().find(Namespaces.MATH, 'Add')).toBe(add);

        expect(mockRareLoads).toBe(1);
        expect(mockDateLoads).toBe(0);
        expect(mockLuxonLoads).toBe(0);
    });

    test('finding a date function loads the date code once, and not luxon', async () => {
        const repo = new KIRunFunctionRepository();

        const [day, now] = await Promise.all([
            repo.find(Namespaces.DATE, 'GetDay'),
            repo.find(Namespaces.DATE, 'GetCurrentTimestamp'),
        ]);

        expect(day!.getSignature().getFullName()).toBe('System.Date.GetDay');
        expect(day!.getSignature().getParameters().has('isoTimeStamp')).toBe(true);
        expect(now!.getSignature().getFullName()).toBe('System.Date.GetCurrentTimestamp');
        expect(await new KIRunFunctionRepository().find(Namespaces.DATE, 'GetDay')).toBe(day);

        expect(mockDateLoads).toBe(1);
        expect(mockLuxonLoads).toBe(0);
    });

    test('a date step in a branch that does not run does not load luxon', async () => {
        // The runtime calls find() for every step when it builds the plan, so this
        // definition finds GetCurrentTimestamp although the step never runs.
        const definition = FunctionDefinition.from({
            name: 'DateInUntakenBranch',
            namespace: 'Test',
            steps: {
                check: {
                    statementName: 'check',
                    namespace: 'System',
                    name: 'If',
                    parameterMap: {
                        condition: { one: { key: 'one', type: 'VALUE', value: false } },
                    },
                },
                now: {
                    statementName: 'now',
                    namespace: 'System.Date',
                    name: 'GetCurrentTimestamp',
                    dependentStatements: { 'Steps.check.true': true },
                },
            },
        });
        const repo = new KIRunFunctionRepository();

        const plan = await new KIRuntime(definition).getExecutionPlan(
            repo,
            new KIRunSchemaRepository(),
        );
        expect(plan.getVerticesData().flatMap((e) => e.getMessages())).toStrictEqual([]);

        await new KIRuntime(definition).execute(
            new FunctionExecutionParameters(repo, new KIRunSchemaRepository()),
        );

        expect(mockLuxonLoads).toBe(0);
    });

    test('running a date function loads luxon once', async () => {
        const repo = new KIRunFunctionRepository();
        const day = (await repo.find(Namespaces.DATE, 'GetDay'))!;
        const run = async (timestamp: string) =>
            (
                await day.execute(
                    new FunctionExecutionParameters(repo, new KIRunSchemaRepository()).setArguments(
                        new Map([['isoTimeStamp', timestamp]]),
                    ),
                )
            )
                .allResults()[0]
                .getResult()
                .get('result');

        // Two runs at the same moment share the one load.
        expect(await Promise.all([run('2024-01-05'), run('2024-02-07')])).toStrictEqual([5, 7]);
        expect(mockLuxonLoads).toBe(1);

        expect(await run('2024-03-09')).toBe(9);
        await loadDateLibrary();
        expect(mockLuxonLoads).toBe(1);
        expect(mockDateLoads).toBe(1);
    });

    test('every listed function is found under the name it is listed by', async () => {
        const repo = new KIRunFunctionRepository();

        for (const fullName of await repo.filter('')) {
            // ValidateSchema is listed as System.Object.ValidateSchema but registered
            // under System, as it was before the functions became lazy.
            if (fullName === 'System.Object.ValidateSchema') continue;

            const [namespace, name] = split(fullName);
            const fun = await repo.find(namespace, name);
            expect([fullName, fun?.getSignature().getFullName()]).toStrictEqual([
                fullName,
                fullName,
            ]);
        }
    });

    test('the date names match the date functions, in order', async () => {
        const { createDateFunctions } =
            await import('../../../src/engine/function/system/date/DateFunctions');
        const functions = createDateFunctions();

        expect(Array.from(functions.keys())).toStrictEqual([...DATE_FUNCTION_NAMES]);
        for (const [name, fun] of functions) {
            expect(fun.getSignature().getFullName()).toBe(`${Namespaces.DATE}.${name}`);
        }
    });

    test('every rarely used function is named by its repository', async () => {
        const { createRarelyUsedFunctions } =
            await import('../../../src/engine/function/system/rare/RarelyUsedFunctions');
        const listed = new Set(await new KIRunFunctionRepository().filter(''));
        const rare = createRarelyUsedFunctions();

        expect(Array.from(rare.keys()).sort()).toStrictEqual(
            [
                Namespaces.MATH,
                Namespaces.STRING,
                Namespaces.SYSTEM_ARRAY,
                Namespaces.SYSTEM_OBJECT,
            ].sort(),
        );

        for (const [namespace, functions] of rare) {
            for (const [name, fun] of functions) {
                expect(fun.getSignature().getFullName()).toBe(`${namespace}.${name}`);
                expect(listed.has(`${namespace}.${name}`)).toBe(true);
            }
        }
    });
});

describe('LazyFunctions', () => {
    const fun = { name: 'a function' } as unknown as Function;

    test('loads once for many callers and only for its own names', async () => {
        let loads = 0;
        const lazy = new LazyFunctions(['A', 'B'], async () => {
            loads++;
            return new Map([['A', fun]]);
        });

        expect(lazy.has('A')).toBe(true);
        expect(lazy.has('C')).toBe(false);
        expect(await lazy.get('C')).toBeUndefined();
        expect(loads).toBe(0);

        const [first, second, missing] = await Promise.all([
            lazy.get('A'),
            lazy.get('A'),
            lazy.get('B'),
        ]);
        expect(first).toBe(fun);
        expect(second).toBe(fun);
        // Named but absent from what the loader returned.
        expect(missing).toBeUndefined();
        expect(loads).toBe(1);
    });

    test('a failed load is reported and tried again on the next call', async () => {
        let loads = 0;
        const lazy = new LazyFunctions(['A'], async () => {
            loads++;
            if (loads === 1) throw new Error('chunk did not load');
            return new Map([['A', fun]]);
        });

        await expect(lazy.get('A')).rejects.toThrow('chunk did not load');
        expect(await lazy.get('A')).toBe(fun);
        expect(loads).toBe(2);
    });
});
