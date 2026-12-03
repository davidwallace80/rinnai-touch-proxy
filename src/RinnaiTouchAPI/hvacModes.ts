export type HvacMode = 'off' | 'fan_only' | 'cool' | 'heat' | 'heat_cool';

export interface HvacModeTarget {
  operatingState: 'off' | 'on' | 'fan';
  settings?: Record<string, string>; // applied once the operating state is set
}

export interface HvacStep {
  command: string;
  value: string;
}

// home assistant hvac modes for each service, as the operating state and settings the controller needs.
export const hvacModes: Record<string, Partial<Record<HvacMode, HvacModeTarget>>> = {
  reverseCycle: {
    off: {operatingState: 'off'},
    fan_only: {operatingState: 'fan'},
    cool: {operatingState: 'on', settings: {reverseCycleMode: 'cooling'}},
    heat: {operatingState: 'on', settings: {reverseCycleMode: 'heating'}},
    heat_cool: {operatingState: 'on', settings: {reverseCycleMode: 'cooling_heating'}},
  },
  gasHeating: {
    off: {operatingState: 'off'},
    fan_only: {operatingState: 'fan'},
    heat: {operatingState: 'on'},
  },
  addonCooling: {
    off: {operatingState: 'off'},
    fan_only: {operatingState: 'fan'},
    cool: {operatingState: 'on'},
  },
};

// services whose hvac modes have been verified against real hardware.
export const testedServices = ['reverseCycle'];

// commands needed to move a service from its current config to the target.
// the controller only accepts on <-> fan via off, so that switch goes through off first.
export function planHvacSteps(current: Record<string, any>, target: HvacModeTarget): HvacStep[] {
  const steps: HvacStep[] = [];
  const currentState = current.operatingState;

  if (currentState !== target.operatingState) {
    if (currentState && currentState !== 'off' && target.operatingState !== 'off') {
      steps.push({command: 'operatingState', value: 'off'});
    }
    steps.push({command: 'operatingState', value: target.operatingState});
  }

  for (const [command, value] of Object.entries(target.settings ?? {})) {
    if (current[command] !== value) {
      steps.push({command, value});
    }
  }

  return steps;
}

// home assistant hvac mode matching a service's current config, or undefined if none match.
export function currentHvacMode(service: string, current: Record<string, any>): HvacMode | undefined {
  const modes = hvacModes[service] ?? {};
  return (Object.keys(modes) as HvacMode[]).find(mode => {
    const target = modes[mode];
    return current.operatingState === target.operatingState && Object.entries(target.settings ?? {}).every(([command, value]) => current[command] === value);
  });
}
