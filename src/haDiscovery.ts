import {hvacModes} from './RinnaiTouchAPI/hvacModes';
import {CONFIG_CMD_TOPIC, CONFIG_TOPIC, HVAC_MODE_CMD_TOPIC, ONLINE_TOPIC} from './topics';

const OPERATING_STATE_LABELS = {off: 'Off', on: 'On', fan: 'Fan Only'};
// entity names and ids per service; reverse cycle keeps the unique ids it was first published with
const HA_SERVICE_INFO = {
  reverseCycle: {id: 'reverse_cycle', name: 'Reverse Cycle', climateId: 'zone_common', climateName: 'Reverse Cycle Zone Control'},
  gasHeating: {id: 'gas_heating', name: 'Gas Heating', climateId: 'gas_heating_zone_common', climateName: 'Gas Heating Zone Control'},
  addonCooling: {id: 'addon_cooling', name: 'Add-on Cooling', climateId: 'addon_cooling_zone_common', climateName: 'Add-on Cooling Zone Control'},
};
// entities from earlier versions, removed from home assistant on every start
const HA_RETIRED_ENTITIES = [{type: 'switch', id: 'rinnai_touch_proxy_reverse_cycle_operating_state'}, ...['off', 'on', 'fan'].map(state => ({type: 'button', id: `rinnai_touch_proxy_reverse_cycle_operating_state_${state}`}))];

export interface HaEntity {
  type: string;
  config: {unique_id: string; [key: string]: any};
}

export function systemHaEntities(): HaEntity[] {
  return [
    {
      type: 'binary_sensor',
      config: {
        name: 'Proxy Status',
        unique_id: 'rinnai_touch_proxy_status',
        state_topic: ONLINE_TOPIC,
        device_class: 'problem',
        payload_on: 'false',
        payload_off: 'true',
      },
    },
    {
      type: 'binary_sensor',
      config: {
        name: 'System Status',
        unique_id: 'rinnai_touch_system_status',
        state_topic: `${CONFIG_TOPIC}/system/faultDetected`,
        device_class: 'problem',
        payload_on: 'true',
        payload_off: 'false',
        json_attributes_topic: CONFIG_TOPIC,
      },
    },
  ];
}

export function serviceHaEntities(service: string, currentTemp?: HaCurrentTemp): HaEntity[] {
  const info = HA_SERVICE_INFO[service];
  const topic = `${CONFIG_TOPIC}/${service}`;

  const entities: HaEntity[] = [
    {
      type: 'climate',
      config: {
        name: info.climateName,
        unique_id: `rinnai_touch_proxy_${info.climateId}`,
        modes: Object.keys(hvacModes[service]),
        mode_state_topic: `${topic}/hvacMode`,
        mode_command_topic: `${HVAC_MODE_CMD_TOPIC}/${service}`,
        ...(currentTemp?.topic
          ? {
              current_temperature_topic: currentTemp.topic,
              // anything that isn't a number, e.g. unavailable from mqtt_statestream, shows as unknown
              current_temperature_template: currentTemp.template || `{{ value | float('None') }}`,
            }
          : {
              // controller reports the measured temperature in tenths of a degree, and 999 when unavailable
              current_temperature_topic: `${topic}/currentTemp`,
              current_temperature_template: `{% set temp = value | int(999) %}{{ temp / 10 if temp != 999 else 'None' }}`,
            }),
        temperature_state_topic: `${topic}/setTemp`,
        temperature_state_template: `{% if value == "null" %}None{%else%}{{ value }}{% endif %}`,
        temperature_command_topic: CONFIG_CMD_TOPIC,
        temperature_command_template: `["${service}", "setTemp", "{{value|int}}"]`,
        temperature_unit: 'C',
        temp_step: 1,
        // shows the current temperature in tenths; the setpoint still moves and is sent in whole degrees (temp_step, command template)
        precision: 0.1,
        min_temp: 8,
        max_temp: 30,
      },
    },
    {
      type: 'sensor',
      config: {
        name: `${info.name} Status`,
        unique_id: `rinnai_touch_proxy_${info.id}_operating_state_sensor`,
        icon: 'mdi:hvac',
        state_topic: `${topic}/operatingState`,
        device_class: 'enum',
        options: Object.values(OPERATING_STATE_LABELS),
        value_template: `{% set lookup = ${JSON.stringify(OPERATING_STATE_LABELS)} %}{{ lookup.get(value) }}`,
      },
    },
    {
      type: 'number',
      config: {
        name: `${info.name} Fan Speed`,
        unique_id: `rinnai_touch_proxy_${info.id}_fan_speed`,
        icon: 'mdi:fan',
        mode: 'slider',
        min: 1,
        max: 16,
        step: 1,
        state_topic: `${topic}/fanSpeed`,
        // controller reports 00 when the fan has no speed (e.g. unit off), which is outside the slider range,
        // so publish HA's payload_reset value instead and the entity shows as unknown
        value_template: `{% set speed = value | int(0) %}{{ speed if speed > 0 else 'None' }}`,
        command_topic: CONFIG_CMD_TOPIC,
        // controller reports and confirms fan speed as a zero-padded two digit string
        command_template: `["${service}", "fanSpeed", "{{ '%02d' % (value | int) }}"]`,
      },
    },
  ];

  // these status fields are only reported by reverse cycle
  if (service === 'reverseCycle') {
    const binarySensor = (name: string, id: string, field: string, payloadOn: string, payloadOff: string): HaEntity => ({
      type: 'binary_sensor',
      config: {name, unique_id: `rinnai_touch_proxy_reverse_cycle_${id}`, state_topic: `${topic}/${field}`, payload_on: payloadOn, payload_off: payloadOff},
    });
    entities.push(
      binarySensor('Reverse Cycle Calling Cooling', 'cooling_called', 'coolingCalled', 'true', 'false'),
      binarySensor('Reverse Cycle Calling Heat', 'heating_called', 'heatingCalled', 'true', 'false'),
      binarySensor('Reverse Cycle Compressor', 'compressor_state', 'compressorState', 'on', 'off'),
      binarySensor('Reverse Cycle Fan', 'fan_state', 'fanState', 'on', 'off')
    );
  }

  return entities;
}

// mqtt topic to read the climate's current temperature from instead of the controller
export interface HaCurrentTemp {
  topic?: string; // HA_CURRENT_TEMP_TOPIC
  template?: string; // HA_CURRENT_TEMP_TEMPLATE
}

export interface HaDiscoveryOptions {
  discovery: boolean; // HA_DISCOVERY
  services?: string[]; // HA_SERVICES, undefined to publish every installed service
  currentTemp?: HaCurrentTemp;
}

export interface HaDiscoveryPlan {
  services: string[]; // services entities are published for
  ignored: string[]; // HA_SERVICES entries that aren't supported
  notInstalled: string[]; // HA_SERVICES entries that the controller doesn't have
  publish: HaEntity[];
  remove: {type: string; id: string}[];
}

export function parseHaDiscovery(value?: string): boolean {
  return (value || 'true').trim().toLowerCase() !== 'false';
}

// unset or empty publishes every installed service, 'none' publishes none
export function parseHaServices(value?: string): string[] | undefined {
  if (!value?.trim()) {
    return undefined;
  }
  return value
    .split(',')
    .map(s => s.trim())
    .filter(s => s && s.toLowerCase() !== 'none');
}

// works out which entities to publish and which to remove. anything not published is removed,
// so entities never linger in home assistant after a service or discovery is turned off.
export function planHaDiscovery(installedServices: string[], options: HaDiscoveryOptions): HaDiscoveryPlan {
  const installed = Object.keys(hvacModes).filter(s => installedServices.includes(s));
  const requested = options.services;
  const services = !options.discovery ? [] : requested ? installed.filter(s => requested.includes(s)) : installed;

  const plan: HaDiscoveryPlan = {
    services,
    ignored: requested?.filter(s => !hvacModes[s]) ?? [],
    notInstalled: requested?.filter(s => hvacModes[s] && !installed.includes(s)) ?? [],
    publish: [],
    remove: HA_RETIRED_ENTITIES.map(e => ({...e})),
  };

  const add = (entities: HaEntity[], publish: boolean) => {
    for (const entity of entities) {
      publish ? plan.publish.push(entity) : plan.remove.push({type: entity.type, id: entity.config.unique_id});
    }
  };
  add(systemHaEntities(), options.discovery);
  for (const service of Object.keys(hvacModes)) {
    add(serviceHaEntities(service, options.currentTemp), services.includes(service));
  }

  return plan;
}
