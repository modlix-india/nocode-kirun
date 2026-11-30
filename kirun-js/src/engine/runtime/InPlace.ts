import { ContextElement } from './ContextElement';

/**
 * Support for the opt-in `inPlace` flag of the array functions (AddFirst, InsertLast, Insert,
 * Delete, DeleteFirst, DeleteLast, DeleteFrom, Concatenate, Sort, Reverse, Fill, Rotate, Shuffle,
 * RemoveDuplicates) and of System.Object ObjectPutValue / ObjectDeleteKey.
 *
 * Without the flag these functions copy their `source` on every call, the runtime validates every
 * element of it and rebuilds the result into Steps, so a loop that grows a Context array one item
 * at a time is O(n^2). With the flag, and only when the statement's `source` is a plain Context
 * path (see {@link InPlace.SOURCE_PATH_REGEX}) to a value of the right type, the runtime hands the
 * function the object at that path and the function changes it directly.
 *
 * Ownership: a Context value can be an object that the caller or the page store also holds
 * (Context.Set stores the reference it is given). Such an object is never changed. The first
 * in-place change of a path in a run makes a shallow copy, writes it at the Context path and
 * records it in the run's {@link InPlaceOwnership}; later changes in the same run change the copy.
 * Every check that can fail is made before anything changes, so a failing step leaves the value as
 * it was.
 */
export enum InPlaceKind {
    /** The value at the path must be an array. */
    ARRAY = 'ARRAY',
    /** The value at the path must be a plain object (not an array). */
    OBJECT = 'OBJECT',
    /** The value at the path may be an array or a plain object. */
    ARRAY_OR_OBJECT = 'ARRAY_OR_OBJECT',
}

/**
 * The objects a single KIRuntime execution created itself and may therefore change in place.
 * One instance per KIRuntime execution; a child function run gets its own.
 */
export class InPlaceOwnership {
    private readonly owned: WeakSet<object> = new WeakSet();

    public isOwned(obj: any): boolean {
        return isContainer(obj) && this.owned.has(obj);
    }

    public own(obj: any): void {
        if (isContainer(obj)) this.owned.add(obj);
    }

    /**
     * Returns obj when owned, otherwise a shallow copy of it that is recorded as owned. Values
     * that are not arrays or plain objects (primitives, dates, ...) are returned as they are.
     */
    public ownedCopyOf(obj: any): any {
        if (this.isOwned(obj) || !(Array.isArray(obj) || isPlainObject(obj))) return obj;
        const copy = shallowCopy(obj);
        this.own(copy);
        return copy;
    }
}

/**
 * What a function receives when the flag applies: the object it changes (owned by the run and
 * already at the Context path) and the run's ownership, for functions that also change containers
 * nested inside it (ObjectPutValue).
 */
export class InPlaceTarget {
    private readonly value: any;
    private readonly ownership: InPlaceOwnership;

    public constructor(value: any, ownership: InPlaceOwnership) {
        this.value = value;
        this.ownership = ownership;
    }

    public getValue(): any {
        return this.value;
    }

    public getOwnership(): InPlaceOwnership {
        return this.ownership;
    }
}

type PathSegment = string | number;

export class InPlace {
    /** Name of the boolean parameter that opts a statement in. */
    public static readonly PARAMETER_NAME: string = 'inPlace';

    /** Name of the parameter whose value is changed in place. */
    public static readonly SOURCE_PARAMETER_NAME: string = 'source';

    /**
     * The only `source` expressions that qualify: a plain Context path made of identifiers and
     * literal non-negative indexes. No computed index, no quotes, no operators, no other prefix
     * (Page., Store., ... never qualify: the page store is not changed in place because
     * components detect changes by new references).
     */
    public static readonly SOURCE_PATH_REGEX: RegExp =
        /^Context\.[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*|\[\d+\])*$/;

    private static readonly SEGMENT_REGEX: RegExp = /\.([A-Za-z_$][A-Za-z0-9_$]*)|\[(\d+)\]/g;

    /**
     * Resolves the object a statement changes in place, or returns undefined when the flag does
     * not apply and the step must run exactly as it does without the flag.
     *
     * When the value at the path is not owned by the run yet, it is shallow-copied (and so is
     * every container above it that the run does not own), the copy is written at the Context
     * path and recorded as owned, and the copy is returned. This happens before the function
     * runs: the copy has the same content, so a failing step still leaves the value as it was,
     * and steps of the same wave that change the same path all change the one copy.
     *
     * @param context the Context of the running KIRuntime
     * @param expression the statement's single `source` EXPRESSION
     * @param evaluatedSource what the runtime evaluated `source` to; the value at the path must be
     *        this very object, so the in-place path never disagrees with normal evaluation
     */
    public static resolveTarget(
        context: Map<string, ContextElement> | undefined,
        expression: string | undefined,
        evaluatedSource: any,
        kind: InPlaceKind,
        ownership: InPlaceOwnership,
    ): InPlaceTarget | undefined {
        if (!context || !expression) return undefined;

        const path = expression.trim();
        if (!InPlace.SOURCE_PATH_REGEX.test(path)) return undefined;

        const first = /^Context\.([A-Za-z_$][A-Za-z0-9_$]*)/.exec(path)!;
        const ce = context.get(first[1]);
        if (!ce) return undefined;

        const segments: PathSegment[] = [];
        const segRegex = new RegExp(InPlace.SEGMENT_REGEX.source, 'g');
        segRegex.lastIndex = first[0].length;
        let m: RegExpExecArray | null;
        while ((m = segRegex.exec(path))) segments.push(m[1] ?? Number(m[2]));

        // values[0] is the Context element's value, values[i] the value after segments[i - 1].
        const values: any[] = [ce.getElement()];
        for (const seg of segments) {
            const next = InPlace.child(values[values.length - 1], seg);
            if (next === undefined) return undefined;
            values.push(next);
        }

        const value = values[values.length - 1];
        if (value !== evaluatedSource || !InPlace.isKind(value, kind)) return undefined;

        if (ownership.isOwned(value)) return new InPlaceTarget(value, ownership);

        // Copy the value, then every container above it the run does not own, linking each copy
        // into the copy of its parent; the topmost copy goes into the first owned ancestor or
        // into the Context element itself.
        const target = ownership.ownedCopyOf(value);
        let child = target;
        for (let i = values.length - 2; i >= 0; i--) {
            const parent = values[i];
            if (ownership.isOwned(parent)) {
                parent[segments[i]] = child;
                return new InPlaceTarget(target, ownership);
            }
            const parentCopy = ownership.ownedCopyOf(parent);
            parentCopy[segments[i]] = child;
            child = parentCopy;
        }
        ce.setElement(child);

        return new InPlaceTarget(target, ownership);
    }

    /** Reads one path segment the way a plain Context path is read; undefined when it can't. */
    private static child(parent: any, seg: PathSegment): any {
        if (Array.isArray(parent)) {
            if (typeof seg !== 'number' || seg >= parent.length) return undefined;
            return parent[seg];
        }
        // Only JSON-like containers are walked (and possibly shallow-copied).
        if (!isPlainObject(parent)) return undefined;
        const key = String(seg);
        // `length` reads a size, never a member; inherited and prototype keys are not paths.
        if (key === 'length' || key === '__proto__') return undefined;
        if (!Object.prototype.hasOwnProperty.call(parent, key)) return undefined;
        return parent[key];
    }

    private static isKind(value: any, kind: InPlaceKind): boolean {
        const isArray = Array.isArray(value);
        const isObject = !isArray && isPlainObject(value);
        if (kind === InPlaceKind.ARRAY) return isArray;
        if (kind === InPlaceKind.OBJECT) return isObject;
        return isArray || isObject;
    }
}

function isContainer(v: any): boolean {
    return v !== null && typeof v === 'object';
}

function isPlainObject(v: any): boolean {
    if (!isContainer(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
}

function shallowCopy(v: any): any {
    return Array.isArray(v) ? [...v] : { ...v };
}
