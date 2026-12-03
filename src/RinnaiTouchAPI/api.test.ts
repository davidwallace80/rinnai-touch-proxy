import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RinnaiTouchApi} from './api';

// api with an in-memory reverse cycle config; commands apply after a short delay, like the controller.
function fakeApi(initial: Record<string, string>, failOn?: string) {
  const api = new RinnaiTouchApi('localhost', 1);
  api.log.settings.minLevel = 6;
  api.hvacStepDelay = 0;
  api.commandTimeout = 100;

  const state = {...initial};
  const sent: string[] = [];
  api.config = () => ({system: {reverseCycle: true}, reverseCycle: {...state}});
  api.command = async (service, command, value) => {
    sent.push(`${command}=${value}`);
    if (`${command}=${value}` === failOn) {
      return false;
    }
    await new Promise(resolve => setTimeout(resolve, 5));
    state[command] = value;
    return true;
  };

  return {api, state, sent};
}

test('setHvacMode runs every step in order', async () => {
  const {api, state, sent} = fakeApi({operatingState: 'fan', reverseCycleMode: 'cooling'});
  assert.equal(await api.setHvacMode('reverseCycle', 'heat'), true);
  assert.deepEqual(sent, ['operatingState=off', 'operatingState=on', 'reverseCycleMode=heating']);
  assert.equal(state.operatingState, 'on');
  assert.equal(api.hvacMode('reverseCycle'), 'heat');
});

test('setHvacMode stops at the first failed step', async () => {
  const {api, sent} = fakeApi({operatingState: 'fan', reverseCycleMode: 'cooling'}, 'operatingState=off');
  assert.equal(await api.setHvacMode('reverseCycle', 'heat'), false);
  assert.deepEqual(sent, ['operatingState=off']);
});

test('setHvacMode queues overlapping calls', async () => {
  const {api, sent} = fakeApi({operatingState: 'off', reverseCycleMode: 'cooling'});
  const results = await Promise.all([api.setHvacMode('reverseCycle', 'fan_only'), api.setHvacMode('reverseCycle', 'heat')]);
  assert.deepEqual(results, [true, true]);
  // the second call plans from the state the first one left behind
  assert.deepEqual(sent, ['operatingState=fan', 'operatingState=off', 'operatingState=on', 'reverseCycleMode=heating']);
});

test('setHvacMode rejects modes the service does not support', async () => {
  const {api} = fakeApi({operatingState: 'off'});
  await assert.rejects(api.setHvacMode('reverseCycle', 'dry'), /not valid/);
  await assert.rejects(api.setHvacMode('gasHeating', 'heat'), /unavailble/);
});

test('waitForStatus resolves on the first matching status update', async () => {
  const api = new RinnaiTouchApi('localhost', 1);
  let value = 'off';
  setTimeout(() => {
    value = 'on';
    api.emit('statusChanged');
  }, 10);
  const start = Date.now();
  assert.equal(await api.waitForStatus(() => value === 'on', 1000), true);
  assert.ok(Date.now() - start < 500);
  assert.equal(api.listenerCount('statusChanged'), 0);
});

test('waitForStatus resolves immediately when already satisfied', async () => {
  const api = new RinnaiTouchApi('localhost', 1);
  assert.equal(await api.waitForStatus(() => true, 1000), true);
});

test('waitForStatus times out', async () => {
  const api = new RinnaiTouchApi('localhost', 1);
  api.emit('statusChanged');
  assert.equal(await api.waitForStatus(() => false, 50), false);
  assert.equal(api.listenerCount('statusChanged'), 0);
});

test('command confirms on the status update that applies it', async () => {
  const api = new RinnaiTouchApi('localhost', 1);
  api.log.settings.minLevel = 6;
  const state = {operatingState: 'off'};
  const sent: string[] = [];
  api.config = () => ({system: {reverseCycle: true}, reverseCycle: {...state}});
  api.send = command => {
    sent.push(command);
    setTimeout(() => {
      state.operatingState = 'on';
      api.emit('statusChanged');
    }, 10);
  };

  assert.equal(await api.command('reverseCycle', 'operatingState', 'on'), true);
  assert.deepEqual(sent, ['{"RCOM":{"OOP":{"ST":"N"}}}']);
});
