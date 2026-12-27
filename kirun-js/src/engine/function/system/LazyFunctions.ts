import { Function } from '../Function';

/**
 * A group of functions whose code is loaded on first use.
 *
 * The names are known up front, so a repository can list them and say "not mine"
 * without loading anything. The loader runs once, on the first get() of a name in
 * the group, and every caller shares that one load. A load that fails is
 * forgotten, so the next get() tries again.
 */
export class LazyFunctions {
    private readonly names: ReadonlySet<string>;
    private loading?: Promise<Map<string, Function>>;

    public constructor(
        names: readonly string[],
        private readonly loader: () => Promise<Map<string, Function>>,
    ) {
        this.names = new Set(names);
    }

    public has(name: string): boolean {
        return this.names.has(name);
    }

    public async get(name: string): Promise<Function | undefined> {
        if (!this.names.has(name)) return undefined;
        return (await this.load()).get(name);
    }

    private load(): Promise<Map<string, Function>> {
        if (!this.loading) {
            const loading = this.loader();
            this.loading = loading;
            loading.catch(() => {
                if (this.loading === loading) this.loading = undefined;
            });
        }
        return this.loading;
    }
}
