# Rinnai/Brivis Touch MQTT Proxy

This project is an MQTT proxy that interfaces with the Brivis/Rinnai Touch WiFi Kit, allowing you to control their air conditioners via MQTT. This was developed to address the lack of support in the official app for older Reverse Cycle systems, even though the hardware module does support them.

The MQTT proxy translates MQTT commands into raw commands understood by the WiFi module and forwards them to the device. Additionally, it publishes Home Assistant discovery configuration to the MQTT topic, allowing for automatic integration with Home Assistant.

**Note**: This is a "rough and ready" implementation. While it supports other systems, the limited testing has mainly been focused on reverse cycle systems.

## Features

- **Control Brivis/Rinnai systems via MQTT**: Send commands to an MQTT topic that the proxy translates into commands the WiFi module understands.
- **Home Assistant Integration**: Discovery configuration is published for the services installed on the controller, allowing for automatic integration with Home Assistant.
- **Supports multiple systems**: While the focus of this implementation is on Reverse Cycle systems, it can support other Brivis/Rinnai systems, though it has not been thoroughly tested.

## Requirements

- Node.js
- MQTT broker (e.g., Mosquitto)
- Brivis/Rinnai Touch WiFi Kit

## Installation

1. Clone this repository:

   ```bash
   git clone https://github.com/davidwallace80/rinnai-touch-proxy.git
   cd rinnai-touch-proxy
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Configure the following environment variables, either directly or by copying `.env.example` to `.env` and updating it:

   ```env
   MQTT_HOST=<your-mqtt-broker-host>
   MQTT_PORT=<your-mqtt-broker-port> # default is 1883
   RINNAI_HOST=<your-rinnai-host-ip> #optional - self (UDP) discovery will be used if not specified. note. will not work in docker.
   RINNAI_PORT=<your-rinnai-port> #optional - self (UDP) discovery will be used if not specified. note. will not work in docker.
   LOG_LEVEL=3
   HA_DISCOVERY=true # optional - set to false to publish no Home Assistant discovery, and remove any published before.
   HA_SERVICES= # optional - comma separated services to publish to Home Assistant, e.g. reverseCycle,gasHeating. unset publishes every installed service, none publishes no services.
   HA_CURRENT_TEMP_TOPIC= # optional - MQTT topic for the climate's current temperature, instead of the controller's. see Current Temperature below.
   HA_CURRENT_TEMP_TEMPLATE= # optional - template to extract the temperature from the topic's payload, e.g. {{ value_json.temperature }}
   ```

4. Run the proxy:
   ```bash
   npm start
   ```

## Usage

Once the proxy is running, it listens for commands published to the configured MQTT topic and translates them into raw commands for the Rinnai module.

### Command Topic

Commands should be published to the MQTT topic: **rinnaitouch/command**

Example command to turn on Reverse Cycle mode:

```json
["reverseCycle", "operatingState", "on"]
```

### HVAC Mode Topic

Publish a Home Assistant HVAC mode to `rinnaitouch/hvacmode/<service>`, e.g. `cool` to **rinnaitouch/hvacmode/reverseCycle**. The proxy sends the commands the controller needs in order, e.g. turning a unit in Fan Only mode off and back on before setting the mode, as the controller only accepts a change between On and Fan Only via Off.

| Service | Modes |
| --- | --- |
| reverseCycle | `off`, `fan_only`, `cool`, `heat`, `heat_cool` |
| gasHeating | `off`, `fan_only`, `heat` |
| addonCooling | `off`, `fan_only`, `cool` |

The result of a command or HVAC mode change is published to **rinnaitouch/command/success**.

### Config Topic

Config can be retreieved from the MQTT topic: **rinnaitouch/config**. Each setting is also published to its own topic, e.g. **rinnaitouch/config/reverseCycle/setTemp**, along with the current HVAC mode, e.g. **rinnaitouch/config/reverseCycle/hvacMode**.

## Home Assistant Integration

The proxy automatically publishes Home Assistant discovery configuration to the MQTT topic homeassistant for each service installed on the controller, or the services listed in `HA_SERVICES`. This will allow Home Assistant to automatically detect and control your air conditioning system. Entities that are no longer published, e.g. after removing a service from `HA_SERVICES`, are removed from Home Assistant.

**Note**: Only reverse cycle has been tested. Gas heating and add-on cooling entities are published when installed, but have not been tested against real hardware; the proxy logs a warning for them on start up. Evaporative cooling is not supported.

Entities published for every system:

- Proxy Status: Reports the online status of the proxy.
- System Status: Reports a fault on the system, with the full config as attributes.

Entities published for each service:

- Zone Control: Controls the HVAC mode (off, fan only, cooling, heating, etc.) and set temperature, and shows the current temperature.
- Status: Reports the operating state (Off, On or Fan Only).
- Fan Speed: Slider to set the fan speed (1-16).

Additional entities published for reverse cycle:

- Calling Cooling / Calling Heat: Whether the system is calling for cooling or heating.
- Compressor / Fan: Whether the compressor and fan are running.

### Current Temperature

Zone Control shows the temperature measured by the controller. If your controller doesn't report one, or you'd rather use a sensor in another room, set `HA_CURRENT_TEMP_TOPIC` to an MQTT topic carrying the temperature, and `HA_CURRENT_TEMP_TEMPLATE` if it needs extracting from a JSON payload, e.g. for a Zigbee2MQTT sensor:

```env
HA_CURRENT_TEMP_TOPIC=zigbee2mqtt/lounge_sensor
HA_CURRENT_TEMP_TEMPLATE={{ value_json.temperature }}
```

For a Home Assistant sensor that isn't already on MQTT, publish it with the [MQTT Statestream](https://www.home-assistant.io/integrations/mqtt_statestream/) integration, using a base topic other than `homeassistant`:

```yaml
mqtt_statestream:
  base_topic: hastates
  include:
    entities:
      - sensor.lounge_temperature
```

and point the proxy at its state topic, with no template needed:

```env
HA_CURRENT_TEMP_TOPIC=hastates/sensor/lounge_temperature/state
```

## Docker

The supplied Dockerfile can be used to create a docker image. Ensure enviroment variables have been supplied when starting the docker container. Note. Discovery of the Rinnai Touch module will not work in docker if host networking is not in use. You will need to supply host and port through environment variables.

### Docker Compose

A `docker-compose.yaml` is supplied, which reads its configuration from a `.env` file.

1. Copy `.env.example` to `.env` and update it to match your MQTT broker and Rinnai Touch module. `RINNAI_HOST` and `RINNAI_PORT` are required, as discovery will not work on the bridge network:

   ```bash
   cp .env.example .env
   ```

2. Build the image and start the container. The proxy is compiled inside the image, so there is no need to run a build beforehand:

   ```bash
   docker compose up -d --build
   ```

After updating the code, repeat step 2. Without `--build`, compose reuses the existing `rinnai-touch-proxy:latest` image and the changes will not be picked up.

The image is only built locally, so `docker compose pull` will not work.

## License

This project is licensed under the MIT License.
