import type { TaskCommand, TaskSnapshot } from '../../src/shared/driverTasks.ts';
import type { VrBakerApiClient } from './vrBakerApiClient.ts';

export async function runTaskCommand(
  command: TaskCommand, current: () => boolean,
  source: () => string, client: () => Pick<VrBakerApiClient, 'request'>,
) {
  if (!current()) throw new Error('Numai Writer poate accesa sarcinile.');
  if (!command || !['snapshot','create','toggle','edit','cancel','close','reschedule','rule_edit'].includes(command.action)) {
    throw new Error('Comanda pentru șoferi este invalidă.');
  }
  const key = command.action === 'snapshot' ? undefined : command.operation_id;
  if (command.action !== 'snapshot' && (typeof key !== 'string' || !/^[a-f0-9-]{36}$/i.test(key))) {
    throw new Error('Identificatorul operației este invalid.');
  }
  const payload = {source_id: source(), command};
  if (Buffer.byteLength(JSON.stringify({action: 'driver_tasks', ...payload})) > 65536) {
    throw new Error('Selecția este prea mare. Redu numărul de magazine sau lungimea notelor.');
  }
  const result = await client().request<TaskSnapshot | {ok: true}>('driver_tasks', payload, key);
  if (!current()) throw new Error('S-a schimbat rolul sau baza de date. Redeschide modulul.');
  if (command.action === 'snapshot') {
    const snapshot = result as TaskSnapshot;
    if (snapshot && [snapshot.drivers,snapshot.stores,snapshot.tasks,snapshot.rules,snapshot.history].every(Array.isArray)) return snapshot;
  } else if (result && 'ok' in result && result.ok === true) return result;
  throw new Error('Răspuns incomplet. Verifică lista înainte de a retrimite.');
}
