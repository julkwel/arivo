/**
 * Runs the writes on one database one after the other. expo-sqlite shares one connection: a
 * transaction opened while another one runs fails, and a user write landing inside the sync's
 * transaction would be taken for a remote change (not noted, never pushed).
 */
const queues = new WeakMap<object, Promise<unknown>>();

export function serialized<T>(db: object, write: () => Promise<T>): Promise<T> {
  const previous = queues.get(db) ?? Promise.resolve();
  const run = previous.then(write, write);
  queues.set(
    db,
    run.catch(() => undefined),
  );
  return run;
}
