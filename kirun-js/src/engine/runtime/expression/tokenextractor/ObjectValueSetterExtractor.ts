import { KIRuntimeException } from '../../../exception/KIRuntimeException';
import { isNullValue } from '../../../util/NullCheck';
import { duplicate } from '../../../util/duplicate';
import { StringFormatter } from '../../../util/string/StringFormatter';
import { InPlaceOwnership } from '../../InPlace';
import { Operation } from '../Operation';
import { TokenValueExtractor } from './TokenValueExtractor';

export class ObjectValueSetterExtractor extends TokenValueExtractor {
    private store: any;
    private prefix: string;
    constructor(store: any, prefix: string) {
        super();
        this.store = store;
        this.prefix = prefix;
    }
    protected getValueInternal(token: string) {
        let parts: string[] = TokenValueExtractor.splitPath(token);
        return this.retrieveElementFrom(token, parts, 1, this.store);
    }

    public getStore(): any {
        return this.store;
    }
    public setStore(store: any): ObjectValueSetterExtractor {
        this.store = store;
        return this;
    }

    public setValue(
        token: string,
        value: any,
        overwrite: boolean = true,
        deleteOnNull: boolean = false,
    ) {
        this.store = duplicate(this.store);
        this.modifyStore(token, value, overwrite, deleteOnNull);
    }

    /**
     * The `inPlace` variant of {@link setValue}, used by ObjectPutValue. The store is the object
     * to change and is not duplicated. Every existing container along the key that the run does
     * not own is shallow-copied, written into its parent and recorded as owned before the final
     * write, so an object shared with the outside is never changed. The whole key is checked
     * before anything changes: a failing call leaves the store untouched and throws the same
     * message setValue would.
     */
    public setValueInPlace(
        token: string,
        value: any,
        overwrite: boolean,
        deleteOnNull: boolean,
        ownership: InPlaceOwnership,
    ) {
        const { walk, last } = this.pathSteps(token);

        let el = this.store;
        for (const step of walk) el = this.peekInto(el, step.segment, step.nextOp);
        this.checkFinal(el, last);

        el = this.store;
        for (const step of walk) el = this.stepInto(el, step.segment, step.nextOp, ownership);
        this.putFinal(el, last, value, overwrite, deleteOnNull);
    }

    private modifyStore(
        stringToken: string,
        value: any,
        overwrite: boolean,
        deleteOnNull: boolean,
    ) {
        const { walk, last } = this.pathSteps(stringToken);

        // Start from index 1 (skip the prefix like 'Store')
        let el = this.store;

        // Navigate to the parent of the final element
        for (const step of walk) el = this.stepInto(el, step.segment, step.nextOp);

        // Set the final value
        this.putFinal(el, last, value, overwrite, deleteOnNull);
    }

    /**
     * Splits a key into the segments to walk through (each with the kind of container to create
     * when it is missing) and the last segment, which is the one written.
     */
    private pathSteps(stringToken: string): {
        walk: { segment: string; nextOp: Operation }[];
        last: string;
    } {
        // Use TokenValueExtractor.splitPath to get path segments instead of Expression parsing
        // This is more reliable as it directly handles the path string
        const parts = TokenValueExtractor.splitPath(stringToken);

        if (parts.length < 2) {
            throw new KIRuntimeException(
                StringFormatter.format('Invalid path: $', stringToken),
            );
        }

        const walk: { segment: string; nextOp: Operation }[] = [];

        // Start from index 1 (skip the prefix like 'Store')
        for (let i = 1; i < parts.length - 1; i++) {
            const part = parts[i];
            const nextPart = parts[i + 1];

            // Parse bracket segments within this part
            const segments = this.parseBracketSegments(part);

            for (let j = 0; j < segments.length; j++) {
                const segment = segments[j];
                const isLastSegmentOfPart = (j === segments.length - 1);

                let nextOp: Operation;
                if (isLastSegmentOfPart) {
                    // This is the last segment of this part, look at the next part
                    const isLastPart = (i === parts.length - 2);
                    if (isLastPart) {
                        nextOp = this.getOpForSegment(parts[parts.length - 1]);
                    } else {
                        nextOp = this.getOpForSegment(nextPart);
                    }
                } else {
                    // There are more segments in this part, look at the next segment
                    nextOp = this.isArrayIndex(segments[j + 1]) ? Operation.ARRAY_OPERATOR : Operation.OBJECT_OPERATOR;
                }

                walk.push({ segment, nextOp });
            }
        }

        // Handle the final part (set the value)
        const finalPart = parts[parts.length - 1];
        const finalSegments = this.parseBracketSegments(finalPart);

        // Navigate through all but the last segment of the final part
        for (let j = 0; j < finalSegments.length - 1; j++) {
            const segment = finalSegments[j];
            const nextOp = this.isArrayIndex(finalSegments[j + 1]) ? Operation.ARRAY_OPERATOR : Operation.OBJECT_OPERATOR;
            walk.push({ segment, nextOp });
        }

        return { walk, last: finalSegments[finalSegments.length - 1] };
    }

    private stepInto(el: any, segment: string, nextOp: Operation, ownership?: InPlaceOwnership): any {
        if (this.isArrayIndex(segment) && Array.isArray(el)) {
            return this.getDataFromArray(el, segment, nextOp, ownership);
        }
        return this.getDataFromObject(el, this.stripQuotes(segment), nextOp, ownership);
    }

    /** {@link stepInto} without changing anything: same checks, a missing container is new. */
    private peekInto(el: any, segment: string, nextOp: Operation): any {
        let je: any;
        if (this.isArrayIndex(segment) && Array.isArray(el)) {
            je = el[this.checkArrayIndex(el, segment)];
        } else {
            this.checkObject(el);
            je = el[this.stripQuotes(segment)];
        }
        if (isNullValue(je)) return nextOp == Operation.OBJECT_OPERATOR ? {} : [];
        return je;
    }

    /** The checks {@link putFinal} makes before it writes. */
    private checkFinal(el: any, lastSegment: string): void {
        if (this.isArrayIndex(lastSegment) && Array.isArray(el)) {
            this.checkArrayIndex(el, lastSegment);
        } else {
            this.checkObject(el);
        }
    }

    private putFinal(
        el: any,
        lastSegment: string,
        value: any,
        overwrite: boolean,
        deleteOnNull: boolean,
    ): void {
        if (this.isArrayIndex(lastSegment) && Array.isArray(el)) {
            this.putDataInArray(el, lastSegment, value, overwrite, deleteOnNull);
        } else {
            this.putDataInObject(el, this.stripQuotes(lastSegment), value, overwrite, deleteOnNull);
        }
    }
    
    /**
     * Parse a path segment that may contain bracket notation.
     * E.g., "addresses[0]" -> ["addresses", "0"]
     * E.g., 'obj["key"]' -> ["obj", "key"]
     */
    private parseBracketSegments(part: string): string[] {
        const segments: string[] = [];
        let start = 0;
        let i = 0;
        
        while (i < part.length) {
            if (part[i] === '[') {
                if (i > start) {
                    segments.push(part.substring(start, i));
                }
                // Find matching ]
                let end = i + 1;
                let inQuote = false;
                let quoteChar = '';
                while (end < part.length) {
                    if (inQuote) {
                        if (part[end] === quoteChar && part[end - 1] !== '\\') {
                            inQuote = false;
                        }
                    } else {
                        if (part[end] === '"' || part[end] === "'") {
                            inQuote = true;
                            quoteChar = part[end];
                        } else if (part[end] === ']') {
                            break;
                        }
                    }
                    end++;
                }
                // Extract bracket content (without the brackets)
                segments.push(part.substring(i + 1, end));
                start = end + 1;
                i = start;
            } else {
                i++;
            }
        }
        
        if (start < part.length) {
            segments.push(part.substring(start));
        }
        
        return segments.length > 0 ? segments : [part];
    }
    
    /**
     * Check if a segment is an array index (numeric)
     */
    private isArrayIndex(segment: string): boolean {
        // Check if it's a pure number (possibly negative)
        return /^-?\d+$/.test(segment);
    }
    
    /**
     * Strip quotes from a segment if present
     */
    private stripQuotes(segment: string): string {
        if ((segment.startsWith('"') && segment.endsWith('"')) ||
            (segment.startsWith("'") && segment.endsWith("'"))) {
            return segment.substring(1, segment.length - 1);
        }
        return segment;
    }
    
    /**
     * Determine the operation type for the next segment
     */
    private getOpForSegment(segment: string): Operation {
        // Check if the segment starts with a bracket or is a pure number
        if (this.isArrayIndex(segment) || segment.startsWith('[')) {
            return Operation.ARRAY_OPERATOR;
        }
        return Operation.OBJECT_OPERATOR;
    }

    private checkArrayIndex(el: any, mem: string): number {
        if (!Array.isArray(el))
            throw new KIRuntimeException(
                StringFormatter.format('Expected an array but found $', el),
            );

        const index = parseInt(mem);
        if (isNaN(index))
            throw new KIRuntimeException(
                StringFormatter.format('Expected an array index but found $', mem),
            );
        if (index < 0)
            throw new KIRuntimeException(
                StringFormatter.format('Array index is out of bound - $', mem),
            );
        return index;
    }

    private checkObject(el: any): void {
        if (Array.isArray(el) || typeof el !== 'object')
            throw new KIRuntimeException(
                StringFormatter.format('Expected an object but found $', el),
            );
    }

    /**
     * Returns the container to walk into. Without ownership this is the existing child (or a new
     * one when missing). With ownership (in place) an existing child the run does not own is
     * replaced by an owned shallow copy first, and a new child is recorded as owned.
     */
    private ownedChild(
        el: any,
        mem: string | number,
        nextOp: Operation,
        ownership?: InPlaceOwnership,
    ): any {
        let je = el[mem];

        if (isNullValue(je)) {
            je = nextOp == Operation.OBJECT_OPERATOR ? {} : [];
            el[mem] = je;
            ownership?.own(je);
        } else if (ownership && !ownership.isOwned(je)) {
            const copy = ownership.ownedCopyOf(je);
            if (copy !== je) el[mem] = je = copy;
        }
        return je;
    }

    private getDataFromArray(
        el: any,
        mem: string,
        nextOp: Operation,
        ownership?: InPlaceOwnership,
    ): any {
        const index = this.checkArrayIndex(el, mem);
        return this.ownedChild(el, index, nextOp, ownership);
    }

    private getDataFromObject(
        el: any,
        mem: string,
        nextOp: Operation,
        ownership?: InPlaceOwnership,
    ): any {
        this.checkObject(el);
        return this.ownedChild(el, mem, nextOp, ownership);
    }

    private putDataInArray(
        el: any,
        mem: string,
        value: any,
        overwrite: boolean,
        deleteOnNull: boolean,
    ): void {
        const index = this.checkArrayIndex(el, mem);

        if (overwrite || isNullValue(el[index])) {
            if (deleteOnNull && isNullValue(value)) el.splice(index, 1);
            else el[index] = value;
        }
    }

    private putDataInObject(
        el: any,
        mem: string,
        value: any,
        overwrite: boolean,
        deleteOnNull: boolean,
    ): void {
        this.checkObject(el);

        if (overwrite || isNullValue(el[mem])) {
            if (deleteOnNull && isNullValue(value)) delete el[mem];
            else el[mem] = value;
        }
    }

    getPrefix(): string {
        return this.prefix;
    }
}
