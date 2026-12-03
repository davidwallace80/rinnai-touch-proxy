// eslint-disable-next-line @typescript-eslint/no-var-requires
require('dotenv').config({quiet: true});
import {Logger} from 'tslog';
import {RinnaiTouchApi} from './RinnaiTouchAPI/api';
import {hvacModes, testedServices} from './RinnaiTouchAPI/hvacModes';
import {HaEntity, parseHaDiscovery, parseHaServices, planHaDiscovery} from './haDiscovery';
import {CONFIG_CMD_TOPIC, CONFIG_TOPIC, HA_DISCOVERY_TOPIC, HVAC_MODE_CMD_TOPIC, ONLINE_TOPIC, STATUS_CMD_TOPIC, STATUS_TOPIC} from './topics';
import mqtt, {MqttClient} from 'mqtt';

const LOG_LEVEL = parseInt(process.env.LOG_LEVEL || '3');
const MQTT_HOST = process.env.MQTT_HOST;
const MQTT_PORT = parseInt(process.env.MQTT_PORT || '1883');
const RINNAI_HOST = process.env.RINNAI_HOST;
const RINNAI_PORT = parseInt(process.env.RINNAI_PORT);
const HA_DISCOVERY = parseHaDiscovery(process.env.HA_DISCOVERY);
const HA_SERVICES = parseHaServices(process.env.HA_SERVICES);
const HA_CURRENT_TEMP = {topic: process.env.HA_CURRENT_TEMP_TOPIC?.trim(), template: process.env.HA_CURRENT_TEMP_TEMPLATE?.trim()};

const log = new Logger({minLevel: LOG_LEVEL});

function publishHaEntity(mqttClient: MqttClient, entity: HaEntity) {
  const entityBase = {
    platform: 'mqtt',
    device: {
      identifiers: ['rinnai_touch_proxy'],
      name: 'Rinnai Touch Proxy',
    },
    availability_topic: ONLINE_TOPIC,
    payload_available: 'true',
    payload_not_available: 'false',
  };

  const config = {...entity.config, ...entityBase};
  log.info(`publishing home assistant discovery for ${entity.type} entity id ${config.unique_id}`);
  mqttClient.publish(`${HA_DISCOVERY_TOPIC}/${entity.type}/${config.unique_id}/config`, JSON.stringify(config, null, 4), {retain: true});
}

function removeHaEntity(mqttClient: MqttClient, type: string, uniqueId: string) {
  log.debug(`removing home assistant discovery for ${type} entity id ${uniqueId}`);
  mqttClient.publish(`${HA_DISCOVERY_TOPIC}/${type}/${uniqueId}/config`, '', {retain: true});
}

function publishHaDiscovery(mqttClient: MqttClient, rinnaiTouch: RinnaiTouchApi) {
  const systemConfig = rinnaiTouch.config().system;
  const plan = planHaDiscovery(
    Object.keys(systemConfig).filter(key => systemConfig[key] === true),
    {discovery: HA_DISCOVERY, services: HA_SERVICES, currentTemp: HA_CURRENT_TEMP}
  );

  plan.ignored.forEach(service => log.warn(`ignoring unsupported service ${service} in HA_SERVICES`));
  plan.notInstalled.forEach(service => log.info(`skipping ${service} from HA_SERVICES, not installed on the controller`));
  log.info(`home assistant discovery ${HA_DISCOVERY ? 'enabled' : 'disabled'}, publishing services: [${plan.services}]`);
  plan.services.filter(s => !testedServices.includes(s)).forEach(service => log.warn(`publishing ${service} (untested)`));

  plan.publish.forEach(entity => publishHaEntity(mqttClient, entity));
  plan.remove.forEach(entity => removeHaEntity(mqttClient, entity.type, entity.id));
}

async function publishRinnaiTouch(mqttClient: MqttClient, rinnaiTouch: RinnaiTouchApi) {
  const config = rinnaiTouch.config();
  log.info(`publishing to mqtt broker on ${mqttClient.options.host}:${mqttClient.options.port}`);
  const replacer = (k, v) => (v !== undefined ? v : null);
  mqttClient.publish(STATUS_TOPIC, JSON.stringify(rinnaiTouch._status.state, replacer, 4), {retain: true});
  mqttClient.publish(CONFIG_TOPIC, JSON.stringify(config, replacer, 4), {retain: true});

  // publish config properties
  for (const service of Object.keys(config)) {
    for (const key of Object.keys(config[service])) {
      const topic = `${CONFIG_TOPIC}/${service}/${key}`;
      const message = config[service][key] !== undefined ? String(config[service][key]) : 'null';
      mqttClient.publish(topic, message, {retain: true});
    }
  }

  // publish home assistant hvac mode, derived from the operating state and settings
  for (const service of Object.keys(hvacModes).filter(s => config[s])) {
    const mode = rinnaiTouch.hvacMode(service);
    if (mode) {
      mqttClient.publish(`${CONFIG_TOPIC}/${service}/hvacMode`, mode, {retain: true});
    }
  }
}

async function main() {
  log.info('starting rinnai touch proxy...');
  log.debug('debug enabled!');

  if (!MQTT_HOST) {
    throw new Error('mqtt host not specified!');
  }

  // Rinnai Touch setup
  const rinnaiTouch = RINNAI_HOST && RINNAI_PORT ? new RinnaiTouchApi(RINNAI_HOST, RINNAI_PORT) : new RinnaiTouchApi();
  let mqttClient: MqttClient | undefined;

  // shut down cleanly on docker stop (SIGTERM) and ctrl+c (SIGINT). closing the connection properly lets the
  // rinnai touch module free it straight away; a lingering connection makes it refuse the next one.
  const shutdown = async (signal: string) => {
    log.info(`received ${signal}, stopping rinnai touch proxy...`);
    await rinnaiTouch.disconnect();
    if (mqttClient) {
      mqttClient.publish(ONLINE_TOPIC, 'false', {retain: true}); // a clean disconnect doesn't send the will message
      await mqttClient.endAsync();
      log.info('disconnected mqtt broker.');
    }
    process.exit(0);
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  await rinnaiTouch.connect();

  // MQTT setup
  mqttClient = mqtt.connect({
    host: MQTT_HOST,
    port: MQTT_PORT,
    keepalive: 15,
    will: {topic: ONLINE_TOPIC, payload: Buffer.from('false', 'utf8'), retain: true},
  });

  mqttClient.on('connect', async () => {
    log.info(`connected to mqtt broker on ${MQTT_HOST}:${MQTT_PORT}`);
    mqttClient.publish(ONLINE_TOPIC, 'true', {retain: true});
    await publishRinnaiTouch(mqttClient, rinnaiTouch);
    publishHaDiscovery(mqttClient, rinnaiTouch);
  });

  mqttClient.on('error', error => log.error(`MQTT error: ${error}`));

  // commands
  mqttClient.on('message', async (topic, payload) => {
    log.info(`command received: ${payload.toString()} on topic: ${topic}`);
    if (topic === CONFIG_CMD_TOPIC) {
      try {
        const command = JSON.parse(payload.toString());

        if (command.length !== 3) {
          throw new Error('invalid command format');
        }
        await rinnaiTouch.connect();
        const result = await rinnaiTouch.command(command[0], command[1], command[2]);
        result ? log.info(`command succesful: ${payload.toString()}`) : log.warn(`command failed: ${payload.toString()}`);
        mqttClient.publish(`${CONFIG_CMD_TOPIC}/success`, String(result));
      } catch (e) {
        log.error(`error processing command: ${e.message}`);
        mqttClient.publish(`${CONFIG_CMD_TOPIC}/success`, 'false');
      }
    }

    if (topic.startsWith(`${HVAC_MODE_CMD_TOPIC}/`)) {
      const service = topic.substring(HVAC_MODE_CMD_TOPIC.length + 1);
      const mode = payload.toString().trim();
      try {
        await rinnaiTouch.connect();
        const result = await rinnaiTouch.setHvacMode(service, mode);
        result ? log.info(`hvac mode set: ${service}=${mode}`) : log.warn(`hvac mode failed: ${service}=${mode}`);
        mqttClient.publish(`${CONFIG_CMD_TOPIC}/success`, String(result));
      } catch (e) {
        log.error(`error processing hvac mode: ${e.message}`);
        mqttClient.publish(`${CONFIG_CMD_TOPIC}/success`, 'false');
      }
    }

    if (topic === STATUS_CMD_TOPIC) {
      await rinnaiTouch.connect();
      rinnaiTouch.send(payload.toString());
    }
  });

  mqttClient.subscribe(CONFIG_CMD_TOPIC);
  mqttClient.subscribe(STATUS_CMD_TOPIC);
  mqttClient.subscribe(`${HVAC_MODE_CMD_TOPIC}/+`);

  rinnaiTouch.on('statusChanged', () => {
    log.info('detected status change on rinnai touch');
    publishRinnaiTouch(mqttClient, rinnaiTouch);
  });

  rinnaiTouch.on('connectionSuccess', () => {
    mqttClient.publish(ONLINE_TOPIC, 'true', {retain: true});
  });

  rinnaiTouch.on('connectionError', () => {
    mqttClient.publish(ONLINE_TOPIC, 'false', {retain: true});
  });

  // stop service from exiting
  setInterval(() => {}, 10 * 60 * 1000);
}

main().catch(err => log.error(`error in main: ${err.message}`));
