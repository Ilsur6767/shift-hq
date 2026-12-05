import { newTrainingOffice } from './world.js';

export const demoStorageKey = 'shift-demo';

export function readTrainingOffice(storage) {
  try {
    storage ??= globalThis.localStorage;
    const saved = JSON.parse(storage.getItem(demoStorageKey));
    if (Array.isArray(saved?.tasks)) return { tasks: saved.tasks };
    const office = newTrainingOffice();
    storage.setItem(demoStorageKey, JSON.stringify(office));
    return office;
  } catch {
    // An unavailable or malformed store must not prevent trying the office.
    return newTrainingOffice();
  }
}
