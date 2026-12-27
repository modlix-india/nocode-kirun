import { Namespaces } from '../../../namespaces/Namespaces';
import { NamespaceFunctionRepository } from '../NamespaceFunctionRepository';
import { loadRarelyUsedFunctions } from '../rare/RarelyUsed';
import { AbstractStringFunction } from './AbstractStringFunction';
import { Concatenate } from './Concatenate';
import { Matches } from './Matches';
import { Split } from './Split';
import { ToString } from './ToString';

/**
 * The System.String functions. A name in place of a function marks one that the
 * apps barely call: its code is in rare/RarelyUsedFunctions.ts and loads on the
 * first find() of it.
 */
export class StringFunctionRepository extends NamespaceFunctionRepository {
    public constructor() {
        super(
            Namespaces.STRING,
            [
                AbstractStringFunction.ofEntryStringAndStringOutput('Trim', (e) => e.trim()),
                AbstractStringFunction.ofEntryStringAndStringOutput('TrimStart', (e) =>
                    e.trimStart(),
                ),
                AbstractStringFunction.ofEntryStringAndStringOutput('TrimEnd', (e) => e.trimEnd()),

                AbstractStringFunction.ofEntryStringAndIntegerOutput('Length', (e) => e.length),

                AbstractStringFunction.ofEntryStringStringAndIntegerOutput('Frequency', (a, b) => {
                    let count = 0;
                    let index = a.indexOf(b);
                    while (index != -1) {
                        count++;
                        index = a.indexOf(b, index + 1);
                    }
                    return count;
                }),

                AbstractStringFunction.ofEntryStringAndStringOutput('LowerCase', (e) =>
                    e.toLocaleLowerCase(),
                ),
                AbstractStringFunction.ofEntryStringAndStringOutput('UpperCase', (e) =>
                    e.toUpperCase(),
                ),
                AbstractStringFunction.ofEntryStringAndBooleanOutput(
                    'IsBlank',
                    (e) => e.trim() === '',
                ),
                AbstractStringFunction.ofEntryStringAndBooleanOutput('IsEmpty', (e) => e === ''),

                AbstractStringFunction.ofEntryStringStringAndBooleanOutput(
                    'Contains',
                    (a, b) => a.indexOf(b) != -1,
                ),
                AbstractStringFunction.ofEntryStringStringAndBooleanOutput('EndsWith', (a, b) =>
                    a.endsWith(b),
                ),
                AbstractStringFunction.ofEntryStringStringAndBooleanOutput('StartsWith', (a, b) =>
                    a.startsWith(b),
                ),
                AbstractStringFunction.ofEntryStringStringAndBooleanOutput(
                    'EqualsIgnoreCase',
                    (a, b) => a.toUpperCase() == b.toUpperCase(),
                ),
                AbstractStringFunction.ofEntryStringStringAndBooleanOutput('Matches', (a, b) =>
                    new RegExp(b).test(a),
                ),
                AbstractStringFunction.ofEntryStringStringAndIntegerOutput('IndexOf', (a, b) =>
                    a.indexOf(b),
                ),
                AbstractStringFunction.ofEntryStringStringAndIntegerOutput('LastIndexOf', (a, b) =>
                    a.lastIndexOf(b),
                ),
                AbstractStringFunction.ofEntryStringIntegerAndStringOutput('Repeat', (a, b) =>
                    a.repeat(b),
                ),

                AbstractStringFunction.ofEntryStringStringIntegerAndIntegerOutput(
                    'IndexOfWithStartPoint',
                    (a, b, c) => a.indexOf(b, c),
                ),
                AbstractStringFunction.ofEntryStringStringIntegerAndIntegerOutput(
                    'LastIndexOfWithStartPoint',
                    (a, b, c) => a.lastIndexOf(b, c),
                ),
                AbstractStringFunction.ofEntryStringStringStringAndStringOutput(
                    'Replace',
                    (a, b, c) => {
                        return a.replaceAll(b, c);
                    },
                ),
                AbstractStringFunction.ofEntryStringStringStringAndStringOutput(
                    'ReplaceFirst',
                    (a, b, c) => a.replace(b, c),
                ),
                AbstractStringFunction.ofEntryStringIntegerIntegerAndStringOutput(
                    'SubString',
                    (a, b, c) => a.substring(b, c),
                ),
                new Concatenate(),
                'DeleteForGivenLength',
                'InsertAtGivenPosition',
                'PostPad',
                'PrePad',
                'RegionMatches',
                'ReplaceAtGivenPosition',
                'Reverse',
                new Split(),
                new ToString(),
                'TrimTo',
                new Matches(),
            ],
            () => loadRarelyUsedFunctions(Namespaces.STRING),
        );
    }
}
