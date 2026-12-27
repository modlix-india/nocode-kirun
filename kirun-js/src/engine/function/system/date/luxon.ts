type Luxon = typeof import('luxon');

let library: Luxon | undefined;
let loading: Promise<void> | undefined;

/**
 * Loads luxon, the date library behind every System.Date function.
 *
 * A date function calls this at the start of execute(), so luxon is fetched when
 * a date function first runs. Finding one, reading its signature or building an
 * execution plan that mentions one does not fetch it. Call it yourself to have
 * luxon ready before the first date function runs. Every caller shares one load,
 * and a load that fails is tried again on the next call.
 */
export function loadDateLibrary(): Promise<void> {
    if (library) return Promise.resolve();
    if (!loading) {
        const attempt: Promise<void> = import('./luxonLibrary').then(
            (e) => {
                library = e;
            },
            (err) => {
                if (loading === attempt) loading = undefined;
                throw err;
            },
        );
        loading = attempt;
    }
    return loading;
}

/** luxon, once loadDateLibrary() has finished. Code that runs inside a date function's execute() can rely on it. */
export function luxon(): Luxon {
    if (!library) {
        throw new Error('The date library is not loaded. Await loadDateLibrary() first.');
    }
    return library;
}
