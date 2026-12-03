import type { Server } from '@prisma/client';

/**
 * Was die Oberfläche anzeigt: ein schlafender Server ist nicht einfach „aus“ –
 * er startet von selbst, sobald jemand beitreten will. Docker kennt diesen
 * Zustand nicht, deshalb wird er erst bei der Ausgabe eingesetzt; intern
 * bleibt `getState` bei „stopped“.
 */
export function presentedState<S extends string>(server: Pick<Server, 'standbySince'>, state: S): S | 'sleeping' {
  return server.standbySince && (state === 'stopped' || state === 'missing') ? 'sleeping' : state;
}
