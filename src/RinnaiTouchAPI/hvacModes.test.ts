import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HvacMode, currentHvacMode, hvacModes, planHvacSteps} from './hvacModes';

const off = {command: 'operatingState', value: 'off'};
const on = {command: 'operatingState', value: 'on'};
const fan = {command: 'operatingState', value: 'fan'};
const rcMode = (value: string) => ({command: 'reverseCycleMode', value});

const rc = (operatingState: string, reverseCycleMode = 'cooling') => ({operatingState, reverseCycleMode});
const plan = (current: Record<string, any>, service: string, mode: HvacMode) => planHvacSteps(current, hvacModes[service][mode]);

test('reverse cycle transitions', () => {
  const cases: [Record<string, any>, HvacMode, object[]][] = [
    [rc('off'), 'off', []],
    [rc('off'), 'cool', [on]],
    [rc('off'), 'heat', [on, rcMode('heating')]],
    [rc('off'), 'fan_only', [fan]],
    [rc('on'), 'off', [off]],
    [rc('on'), 'cool', []],
    [rc('on'), 'heat_cool', [rcMode('cooling_heating')]],
    [rc('on'), 'fan_only', [off, fan]],
    [rc('fan'), 'off', [off]],
    [rc('fan'), 'fan_only', []],
    [rc('fan'), 'cool', [off, on]],
    [rc('fan', 'cooling'), 'heat', [off, on, rcMode('heating')]],
  ];

  for (const [current, mode, expected] of cases) {
    assert.deepEqual(plan(current, 'reverseCycle', mode), expected, `${JSON.stringify(current)} -> ${mode}`);
  }
});

test('power only services', () => {
  assert.deepEqual(plan({operatingState: 'off'}, 'gasHeating', 'heat'), [on]);
  assert.deepEqual(plan({operatingState: 'on'}, 'gasHeating', 'fan_only'), [off, fan]);
  assert.deepEqual(plan({operatingState: 'fan'}, 'addonCooling', 'cool'), [off, on]);
});

test('unknown operating state goes straight to the target', () => {
  assert.deepEqual(plan({}, 'reverseCycle', 'fan_only'), [fan]);
});

test('current hvac mode', () => {
  assert.equal(currentHvacMode('reverseCycle', rc('off', 'heating')), 'off');
  assert.equal(currentHvacMode('reverseCycle', rc('fan')), 'fan_only');
  assert.equal(currentHvacMode('reverseCycle', rc('on', 'cooling_heating')), 'heat_cool');
  assert.equal(currentHvacMode('reverseCycle', {operatingState: 'on'}), undefined);
  assert.equal(currentHvacMode('gasHeating', {operatingState: 'on'}), 'heat');
  assert.equal(currentHvacMode('evapCooling', {operatingState: 'on'}), undefined);
});
