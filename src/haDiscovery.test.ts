import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseHaDiscovery, parseHaServices, planHaDiscovery} from './haDiscovery';

const ids = (entities: {type: string; config: {unique_id: string}}[]) => entities.map(e => `${e.type}/${e.config.unique_id}`).sort();
const removed = (plan: ReturnType<typeof planHaDiscovery>) => plan.remove.map(e => `${e.type}/${e.id}`);

// what the proxy published for reverse cycle before discovery was generated per service
const REVERSE_CYCLE_ENTITIES = [
  'binary_sensor/rinnai_touch_proxy_status',
  'binary_sensor/rinnai_touch_system_status',
  'binary_sensor/rinnai_touch_proxy_reverse_cycle_cooling_called',
  'binary_sensor/rinnai_touch_proxy_reverse_cycle_heating_called',
  'binary_sensor/rinnai_touch_proxy_reverse_cycle_compressor_state',
  'binary_sensor/rinnai_touch_proxy_reverse_cycle_fan_state',
  'sensor/rinnai_touch_proxy_reverse_cycle_operating_state_sensor',
  'number/rinnai_touch_proxy_reverse_cycle_fan_speed',
  'climate/rinnai_touch_proxy_zone_common',
].sort();

test('reverse cycle keeps its existing entity ids and names', () => {
  const plan = planHaDiscovery(['reverseCycle'], {discovery: true});
  assert.deepEqual(ids(plan.publish), REVERSE_CYCLE_ENTITIES);

  const names = Object.fromEntries(plan.publish.map(e => [e.config.unique_id, e.config.name]));
  assert.equal(names.rinnai_touch_proxy_zone_common, 'Reverse Cycle Zone Control');
  assert.equal(names.rinnai_touch_proxy_reverse_cycle_operating_state_sensor, 'Reverse Cycle Status');
  assert.equal(names.rinnai_touch_proxy_reverse_cycle_fan_speed, 'Reverse Cycle Fan Speed');
  assert.equal(names.rinnai_touch_proxy_reverse_cycle_cooling_called, 'Reverse Cycle Calling Cooling');
});

test('retired buttons and switch are always removed', () => {
  const plan = planHaDiscovery(['reverseCycle'], {discovery: true});
  for (const id of ['switch/rinnai_touch_proxy_reverse_cycle_operating_state', 'button/rinnai_touch_proxy_reverse_cycle_operating_state_on']) {
    assert.ok(removed(plan).includes(id), id);
  }
});

test('reverse cycle climate uses the hvac mode topics', () => {
  const climate = planHaDiscovery(['reverseCycle'], {discovery: true}).publish.find(e => e.type === 'climate').config;
  assert.deepEqual(climate.modes, ['off', 'fan_only', 'cool', 'heat', 'heat_cool']);
  assert.equal(climate.mode_state_topic, 'rinnaitouch/config/reverseCycle/hvacMode');
  assert.equal(climate.mode_command_topic, 'rinnaitouch/hvacmode/reverseCycle');
  assert.equal(climate.current_temperature_topic, 'rinnaitouch/config/reverseCycle/currentTemp');
});

test('current temperature can come from another mqtt topic', () => {
  const climate = (currentTemp?: {topic?: string; template?: string}) => planHaDiscovery(['reverseCycle'], {discovery: true, currentTemp}).publish.find(e => e.type === 'climate').config;

  assert.equal(climate({}).current_temperature_topic, 'rinnaitouch/config/reverseCycle/currentTemp');
  assert.equal(climate({topic: 'hastates/sensor/lounge_temperature/state'}).current_temperature_topic, 'hastates/sensor/lounge_temperature/state');
  assert.equal(climate({topic: 'hastates/sensor/lounge_temperature/state'}).current_temperature_template, "{{ value | float('None') }}");
  assert.equal(climate({topic: 'zigbee2mqtt/lounge', template: '{{ value_json.temperature }}'}).current_temperature_template, '{{ value_json.temperature }}');
});

test('only installed services are published, others removed', () => {
  const plan = planHaDiscovery(['reverseCycle', 'gasHeating'], {discovery: true});
  assert.deepEqual(plan.services, ['reverseCycle', 'gasHeating']);
  assert.ok(ids(plan.publish).includes('climate/rinnai_touch_proxy_gas_heating_zone_common'));
  assert.ok(removed(plan).includes('climate/rinnai_touch_proxy_addon_cooling_zone_common'));
  // reverse cycle only sensors aren't generated for other services
  assert.ok(!ids(plan.publish).some(id => id.includes('gas_heating_cooling_called')));
});

test('HA_SERVICES limits the published services', () => {
  const plan = planHaDiscovery(['reverseCycle', 'gasHeating'], {discovery: true, services: ['gasHeating', 'addonCooling', 'evapCooling']});
  assert.deepEqual(plan.services, ['gasHeating']);
  assert.deepEqual(plan.ignored, ['evapCooling']);
  assert.deepEqual(plan.notInstalled, ['addonCooling']);
  assert.ok(removed(plan).includes('climate/rinnai_touch_proxy_zone_common'));
});

test('HA_SERVICES=none keeps only the system entities', () => {
  const plan = planHaDiscovery(['reverseCycle'], {discovery: true, services: parseHaServices('none')});
  assert.deepEqual(ids(plan.publish), ['binary_sensor/rinnai_touch_proxy_status', 'binary_sensor/rinnai_touch_system_status']);
  assert.ok(removed(plan).includes('climate/rinnai_touch_proxy_zone_common'));
});

test('HA_DISCOVERY=false removes everything', () => {
  const plan = planHaDiscovery(['reverseCycle'], {discovery: false});
  assert.deepEqual(plan.publish, []);
  for (const id of REVERSE_CYCLE_ENTITIES) {
    assert.ok(removed(plan).includes(id), id);
  }
});

test('parsing the environment variables', () => {
  assert.equal(parseHaDiscovery(undefined), true);
  assert.equal(parseHaDiscovery(''), true);
  assert.equal(parseHaDiscovery(' False '), false);
  assert.equal(parseHaServices(undefined), undefined);
  assert.equal(parseHaServices('  '), undefined);
  assert.deepEqual(parseHaServices('NONE'), []);
  assert.deepEqual(parseHaServices(' reverseCycle , gasHeating,'), ['reverseCycle', 'gasHeating']);
});
