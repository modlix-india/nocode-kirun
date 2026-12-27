import { Function } from '../../Function';

// One load for every namespace and repository instance: the functions hold no state.
let all: Promise<Map<string, Map<string, Function>>> | undefined;

/**
 * Loads the rarely used functions of a namespace. The four namespaces share one
 * module, so the first call loads all of them and the rest wait on the same load.
 */
export function loadRarelyUsedFunctions(namespace: string): Promise<Map<string, Function>> {
    const loading = (all ??= import('./RarelyUsedFunctions').then((e) =>
        e.createRarelyUsedFunctions(),
    ));
    loading.catch(() => {
        if (all === loading) all = undefined;
    });
    return loading.then((e) => e.get(namespace) ?? new Map());
}
