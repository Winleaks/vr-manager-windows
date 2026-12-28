import assert from 'node:assert/strict';
import test from 'node:test';
import { isChannelAllowedForRole } from '../device/viewerPolicy.ts';
import { runTaskCommand } from './driverTasks.ts';
import { VrBakerApiClient } from './vrBakerApiClient.ts';
import { amountPence, matches, prepareCommand, today, type Change } from '../../src/shared/driverTasks.ts';
import { validateDriverTasks, ensureDriverTasksSuccess } from '../../supabase/functions/external-api/driverTasks.ts';

const source = crypto.randomUUID();
const query = {action: 'snapshot'} as const;
const payload = {source_id: source, command: query};
const create: Change = {
  action: 'create', kind: 'announcement', schedule: 'shift', title: 'Atenție',
  note: '', drivers: [crypto.randomUUID()],
};
const writer = () => true;

test('Viewer is denied before loading Writer identity and credentials, including reads', async () => {
  assert.equal(isChannelAllowedForRole('viewer', 'driver-tasks'), false);
  assert.equal(isChannelAllowedForRole('writer', 'driver-tasks'), true);
  for (const command of [query, prepareCommand(create)]) {
    await assert.rejects(runTaskCommand(command, () => false, () => assert.fail(), () => assert.fail()), /Numai Writer/);
  }
});

test('Edge rejects unbound credentials and malformed commands and never caches snapshots', () => {
  assert.throws(() => validateDriverTasks(payload, 'other', 'writer'), {status: 403});
  assert.throws(() => validateDriverTasks(payload, 'writer', undefined), {status: 403});
  assert.throws(() => validateDriverTasks({...payload, source_id: 'bad'}, 'writer', 'writer'), {status: 400});
  assert.throws(() => validateDriverTasks({...payload, command: create}, 'writer', 'writer'), {status: 400});
  assert.throws(() => validateDriverTasks({...payload, command: {action: 'cash'}}, 'writer', 'writer'), {status: 400});
  assert.equal(validateDriverTasks(payload, 'writer', 'writer'), false);
  assert.equal(validateDriverTasks({...payload, command: prepareCommand(create)}, 'writer', 'writer'), true);
  for (const [code, status] of [['42501',403], ['PT409',409], ['22023',400]] as const) {
    assert.throws(() => ensureDriverTasksSuccess({code}), {status});
  }
});

test('command travels inside the envelope with Writer source and stable UUID on response loss', async () => {
  const first = prepareCommand(create);
  assert.deepEqual(prepareCommand(create, first), first);
  assert.notEqual(prepareCommand({...create, title:'Modificat'} as Change, first).operation_id, first.operation_id);
  let attempts = 0;
  const client = new VrBakerApiClient('a'.repeat(40), {
    endpoint: 'https://invalid.test', wait: async () => {},
    fetchImpl: async (_endpoint, init) => {
      attempts++;
      assert.equal(new Headers(init?.headers).get('Idempotency-Key'), first.operation_id);
      assert.deepEqual(JSON.parse(String(init?.body)), {action:'driver_tasks', source_id:source, command:first});
      if (attempts === 1) throw new Error('offline');
      return Response.json({success:true, data:{ok:true}});
    },
  });
  assert.deepEqual(await runTaskCommand(first, writer, () => source, () => client), {ok:true});
  assert.equal(attempts, 2);
});

test('reject stale roles, incomplete snapshots and oversized payloads', async () => {
  let current = true;
  const client = new VrBakerApiClient('a'.repeat(40), {
    fetchImpl: async () => {
      current = false;
      return Response.json({success:true, data:{}});
    },
  });
  await assert.rejects(runTaskCommand(query, () => current, () => source, () => client), /rolul/);
  await assert.rejects(runTaskCommand(query, writer, () => source, () => client), /incomplet/);
  await assert.rejects(runTaskCommand(prepareCommand({...create, note:'x'.repeat(65536)} as Change), writer, () => source, () => assert.fail()), /prea mare/);
});

test('integer pence, optional requests, multi-field lookup, UK business day across BST', () => {
  assert.equal(amountPence(' '), null);
  assert.equal(amountPence('12,3'), 1230);
  assert.equal(amountPence('0.01'), 1);
  assert.equal(amountPence('1000000000.00'), 100000000000);
  for (const value of ['-1', '0.00', '1.012', '1e3', '1000000000.01']) assert.throws(() => amountPence(value));
  assert.ok(matches('sofer sw1a2aa', 'Șofer', 'SW1A 2AA'));
  assert.ok(!matches('sofer sw1a2aa', 'Șofer', 'SW1A 1AB'));
  assert.equal(today(new Date('2026-07-01T23:01:00Z')), '2026-07-02');
});

test('debt status, separate delivery and original recipient remain distinct', async () => {
  const {taskStatus, responsible, needsReview, isActive} = await import('../../src/shared/driverTasks.ts');
  const task = {kind:'cash', driver_id:'first', status:'open', paid_pence:30000, amount_pence:50000} as import('../../src/shared/driverTasks.ts').Task;
  assert.equal(taskStatus(task), 'Încasat parțial');
  assert.equal(isActive(task), true);
  assert.equal(responsible(task), 'first');
  assert.equal(taskStatus({...task, status:'done', paid_pence:50000}), 'Încasat');
  assert.equal(taskStatus({...task, cash_state:'CONFLICT'}), 'De verificat');
  const mixed = {...task, responsible_id:'second', payments:[{driver_id:'second', amount_pence:57710, confirmed_at_ms:1, debt:false}]};
  assert.equal(responsible(mixed), 'second');
  assert.equal(mixed.driver_id, 'first');
  assert.equal(needsReview(mixed), true);
  assert.equal(taskStatus(mixed), 'De verificat');
  assert.equal(responsible({...mixed, responsible_id:null}), null);
  assert.equal(needsReview({...mixed, status:'closed'}), false);
});
