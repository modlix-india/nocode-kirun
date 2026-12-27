import { Repository } from '../../Repository';
import { Function } from '../Function';
import { LazyFunctions } from './LazyFunctions';

/**
 * The functions of one namespace, some of them loaded only when first asked for.
 *
 * `entries` lists every function of the namespace in the order filter() reports
 * them. A Function, or a [name, Function] pair, is available at once. A string is
 * the name of a function whose code `loader` brings in, so the code of rarely
 * used functions stays out of the first load. find() is the only thing that triggers the load, and a caller that
 * knows what a definition calls can warm it by calling find() early.
 */
export class NamespaceFunctionRepository implements Repository<Function> {
    private readonly eager: Map<string, Function> = new Map();
    private readonly lazy: LazyFunctions;
    private readonly filterableNames: string[];

    public constructor(
        private readonly namespace: string,
        entries: readonly (Function | [string, Function] | string)[],
        loader: () => Promise<Map<string, Function>>,
    ) {
        const names: string[] = [];
        const lazyNames: string[] = [];

        for (const entry of entries) {
            if (typeof entry === 'string') {
                lazyNames.push(entry);
                names.push(entry);
                continue;
            }
            const [name, fun] = Array.isArray(entry)
                ? entry
                : [entry.getSignature().getName(), entry];
            this.eager.set(name, fun);
            names.push(name);
        }

        this.lazy = new LazyFunctions(lazyNames, loader);
        this.filterableNames = names.map((e) => `${namespace}.${e}`);
    }

    public async find(namespace: string, name: string): Promise<Function | undefined> {
        if (namespace != this.namespace) return undefined;
        return this.eager.get(name) ?? this.lazy.get(name);
    }

    public async filter(name: string): Promise<string[]> {
        const lower = name.toLowerCase();
        return this.filterableNames.filter((e) => e.toLowerCase().indexOf(lower) !== -1);
    }
}
