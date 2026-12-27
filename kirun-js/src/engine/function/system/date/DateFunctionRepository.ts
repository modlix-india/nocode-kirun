import { Namespaces } from '../../../namespaces/Namespaces';
import { NamespaceFunctionRepository } from '../NamespaceFunctionRepository';
import { DATE_FUNCTION_NAMES } from './DateFunctionNames';

// One load for every repository instance: the functions hold no state.
let dateFunctions: ReturnType<typeof loadDateFunctions> | undefined;

function loadDateFunctions() {
    return import('./DateFunctions').then((e) => e.createDateFunctions());
}

/**
 * The System.Date functions. Most pages never call one, so their code loads on
 * the first find() of a date function. That is still cheap: luxon, the heavy
 * part, loads only when a date function first runs (see luxon.ts), because the
 * runtime calls find() for every step of a definition, run or not.
 */
export class DateFunctionRepository extends NamespaceFunctionRepository {
    public constructor() {
        super(Namespaces.DATE, DATE_FUNCTION_NAMES, () => {
            const loading = (dateFunctions ??= loadDateFunctions());
            loading.catch(() => {
                if (dateFunctions === loading) dateFunctions = undefined;
            });
            return loading;
        });
    }
}
