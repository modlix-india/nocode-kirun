import type { DateTime } from 'luxon';
import { luxon } from './luxon';

export function getDateTime(isoTimestamp: string): DateTime {
    let dt = luxon().DateTime.fromISO(isoTimestamp, { setZone: true });
    if (!dt?.isValid) {
        throw new Error('Invalid ISO timestamp');
    }
    return dt;
}
