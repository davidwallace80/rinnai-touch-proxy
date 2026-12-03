import _ from 'lodash';
import {RinnaiTouchNet, delay} from './net';
import {serviceCommandSet, systemCommandSet} from './commandSet';
import {HvacMode, currentHvacMode, hvacModes, planHvacSteps} from './hvacModes';

export class RinnaiTouchApi extends RinnaiTouchNet {
  commandTimeout = 5000; // ms to wait for the controller to confirm a command
  hvacStepDelay = 500; // ms between the commands of an hvac mode change
  _hvacQueue: Promise<unknown> = Promise.resolve();

  config() {
    this.log.info('getting config');

    // make status searchable
    const statusObject = _.merge(this._status.state[0], ...this._status.state.slice(1)); // collapse arrays.

    // translate system configuration
    const systemConfig = {};
    for (const setting of Object.keys(systemCommandSet)) {
      systemConfig[setting] = systemCommandSet[setting].values ? systemCommandSet[setting].values[_.get(statusObject, systemCommandSet[setting].path)] : _.get(statusObject, systemCommandSet[setting].path);
    }

    const config = {system: systemConfig};

    // translate service configuration
    const serviceList = _.pickBy(systemCommandSet, o => _.has(o, 'serviceId'));

    for (const service of Object.keys(serviceList)) {
      if (systemConfig[service] === true) {
        const commandSet = serviceCommandSet(serviceList[service]['serviceId']);
        const serviceConfig = {};
        for (const setting of Object.keys(commandSet)) {
          if (commandSet[setting].supportedServices.includes(service)) {
            serviceConfig[setting] = commandSet[setting].values ? commandSet[setting].values[_.get(statusObject, commandSet[setting].path)] : _.get(statusObject, commandSet[setting].path);
          }
        }
        config[service] = serviceConfig;
      }
    }

    this.log.debug(`rinanitouch configuration:\n${JSON.stringify(config, null, 4)}`);
    return config;
  }

  async command(service: string, command: string, value: string): Promise<boolean> {
    this.log.info(`processing command: ${service}.${command}=${value}`);
    const serviceList = _.pickBy(systemCommandSet, o => _.has(o, 'serviceId'));

    // validate service
    if (!(service === 'system' || (serviceList[service] && this.config()['system'][service]))) {
      throw new Error(`${service} service unavailble or not valid!`);
    }

    // set command set.
    const commandSet = service === 'system' ? systemCommandSet : serviceCommandSet(serviceList[service]['serviceId']);

    // validate command
    if (!(commandSet[command] && commandSet[command].readWrite === true && commandSet[command].supportedServices.includes(service))) {
      throw new Error('command not valid');
    }

    // validate value
    if (!(_.invert(commandSet[command].values)[value] || !commandSet[command].values)) {
      throw new Error('value not valid!');
    }

    // construct payload
    const path = commandSet[command].path.split('.');
    const payload = {};
    payload[path[0]] = {};
    payload[path[0]][path[1]] = {};
    payload[path[0]][path[1]][path[2]] = commandSet[command].values ? _.invert(commandSet[command].values)[value] : value;

    // send command
    this.send(JSON.stringify(payload, null, 0));

    // confirm command
    if (await this.waitForStatus(() => this.config()[service]?.[command] === value, this.commandTimeout)) {
      return true;
    }

    this.log.error(`failed to confirm command ${service}.${command}=${value} within timeout`);
    return false;
  }

  // resolves true as soon as a status update satisfies the condition, or false after the timeout.
  waitForStatus(condition: () => boolean, timeout: number): Promise<boolean> {
    return new Promise(resolve => {
      const finish = (result: boolean) => {
        clearTimeout(timer);
        this.off('statusChanged', onStatus);
        resolve(result);
      };
      const onStatus = () => condition() && finish(true);
      const timer = setTimeout(() => finish(false), timeout);
      this.on('statusChanged', onStatus);
      onStatus();
    });
  }

  hvacMode(service: string): HvacMode | undefined {
    const serviceConfig = this.config()[service];
    return serviceConfig ? currentHvacMode(service, serviceConfig) : undefined;
  }

  // sets a home assistant hvac mode, running the commands it needs in order.
  // calls are queued so overlapping mode changes can't interleave their commands.
  setHvacMode(service: string, mode: string): Promise<boolean> {
    const run = () => this.runHvacMode(service, mode);
    const result = this._hvacQueue.then(run, run);
    this._hvacQueue = result.catch(() => undefined);
    return result;
  }

  private async runHvacMode(service: string, mode: string): Promise<boolean> {
    this.log.info(`processing hvac mode: ${service}=${mode}`);
    const target = hvacModes[service]?.[mode as HvacMode];
    if (!target) {
      throw new Error(`hvac mode ${mode} not valid for ${service}!`);
    }

    const serviceConfig = this.config()[service];
    if (!serviceConfig) {
      throw new Error(`${service} service unavailble!`);
    }

    const steps = planHvacSteps(serviceConfig, target);
    for (const [i, step] of steps.entries()) {
      if (i > 0) {
        await delay(this.hvacStepDelay);
      }
      if (!(await this.command(service, step.command, step.value))) {
        this.log.error(`hvac mode ${service}=${mode} stopped at ${step.command}=${step.value}`);
        return false;
      }
    }

    return true;
  }

  async gasHeating(command: string, value: string): Promise<boolean> {
    return this.command('gasHeating', command, value);
  }

  async evapCooling(command: string, value: string): Promise<boolean> {
    return this.command('evapCooling', command, value);
  }

  async addonCooling(command: string, value: string): Promise<boolean> {
    return this.command('addonCooling', command, value);
  }

  async reverseCycle(command: string, value: string): Promise<boolean> {
    return this.command('reverseCycle', command, value);
  }
}
