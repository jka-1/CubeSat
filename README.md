# CubeSat Demo Telemetry Dashboard

This branch contains the hardened 1-4 telemetry handoff for Saturday, August 8, 2026:

- the static dashboard site
- the UDP-to-SSE telemetry bridge
- deploy / backup / rollback scripts
- the ESP-side packet format used by the droplet

The current firmware emits the `0x0006` combined packet. The bridge decodes its raw I²C values and
new ADC peripheral readings into the dashboard view while retaining v1-v3 compatibility.

Use [`LAB_HANDOFF.md`](LAB_HANDOFF.md) for the original command-path hardware checklist and
[`TELEMETRY_TEST_PLAN.md`](TELEMETRY_TEST_PLAN.md) for the recording, login, run-analysis and
provenance deployment plan.

## What this version covers

The dashboard is set up to display these telemetry groups:

- MCU temperature
- PV telemetry
- MPPT input select state and faults
- BMS cell voltages
- optional load telemetry when a second INA226 is available
- MCP9700 peripheral temperature when TEMP_OUT is configured
- TEMT6000 relative light level and calibrated LIGHT_OUT voltage when configured

The bridge supports these test-ready command paths for this firmware build:

- direct I²C register reads and writes
- sensor polling pause / resume for PV, BMS, MPPT, or all sensors
- verified BQ25798 ACDRV1 / ACDRV2 / disable control
- ESP32-S3-DevKitC-1 addressable RGB LED on / off control
- correlated ESP32 command results with explicit timeout reporting

## Repository layout

- `main/` - ESP firmware scaffold and packet generation
- `site/` - static web dashboard deployed to Apache
- `telemetry-bridge/server.js` - Node UDP bridge deployed on the droplet
- `scripts/` - backup, deploy, and rollback helpers
- `TELEMETRY_PACKET_V1.md` - packet reference

## Live deployment values

- branch: `telemetry-fixes-addons`
- repo checkout on droplet: `/opt/cubesat-demo/repo`
- live site root: `/var/www/html`
- live bridge file: `/opt/cubesat-telemetry/server.js`
- service name: `cubesat-telemetry.service`
- UDP telemetry port: `3333`
- bridge HTTP bind: `127.0.0.1:8080`
- SSE endpoint through Apache: `/telemetry/events`
- health endpoint through Apache: `/telemetry/health`
- command endpoint through Apache: `/telemetry/command`

## Current packet format

The ESP32 sends one combined 55-word v6 telemetry packet per scan in either debug mode state.
The firmware starts at its configured scan period, and the `set_scan_period` command adjusts it at runtime.
See [the v6 layout](DEBUG_MODE.md#v6-packet-extension) for IBAT and the INA226 at 0x44.
The bridge can still decode older packets while devices are being upgraded.

- magic: `0x4353`
- version: `0x0006`
- transport: ASCII hex preferred
- word count: `55`
- word order: big-endian

Base field order (words 1 through 20):

1. `0x4353`
2. `0x0006`
3. sequence
4. MCU temp in centi-C, or `0x8000` when not supplied
5. PV INA226 calibration raw (`0x05`)
6. PV INA226 shunt raw (`0x01`)
7. PV INA226 bus raw (`0x02`)
8. PV INA226 power raw (`0x03`)
9. PV INA226 current raw (`0x04`)
10. BMS cell 1 raw
11. BMS cell 2 raw
12. BMS cell 3 raw
13. BMS cell 4 raw
14. BQ25798 register `0x13` raw
15. BQ25798 fault register `0x20` raw
16. tagged sensor polling mask (`0xA500 | active_mask`)
17. peripheral sensor validity and saturation flags
18. peripheral temperature in signed centi-°C
19. calibrated LIGHT_OUT voltage in mV
20. relative light level in basis points (`0` through `10000`)

Peripheral status flag bits are temperature valid, light valid, temperature ADC saturated, and
light ADC saturated in bits 0 through 3 respectively. Data words are ignored when their validity
flag is clear, so an unavailable input never appears as a real zero measurement.

Relative light is `clamp(LIGHT_OUT_mV / 3100, 0, 1)` and is displayed as a percentage. It is not a
lux measurement. The TEMT6000 circuit's 10 kΩ resistor converts phototransistor current to the
LIGHT_OUT voltage; actual response and saturation still require hardware validation.

Known-good example packet:

`4353000603B30A280A0000280FA3000A00320EE50EDF0E5C0E5D00610000A507000309C4060E138800000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000`

Expected decoded values from that example:

- MCU temp: `26.00 °C`
- PV calibration raw: `0x0A00`
- PV shunt raw: `0x0028`
- PV bus raw: `0x0FA3`
- PV power raw: `0x000A`
- PV current raw: `0x0032`
- BMS cells: `0x0EE5`, `0x0EDF`, `0x0E5C`, `0x0E5D`
- MPPT register `0x13`: `0x61` -> `ACDRV1`
- MPPT faults: none
- load: unavailable in the current validated hardware
- automatic polling mask: `0x07` (PV, BMS, and MPPT enabled)
- peripheral temperature: `25.00 °C`
- LIGHT_OUT: `1550 mV`, relative light `50.00%`
- neither ADC reports saturation

## Peripheral GPIO configuration

`main/app_config.h` is not tracked in git. Create it with `cp main/app_config.h.example main/app_config.h`, then fill in your Wi-Fi credentials, server host and device id. Every other setting has a default in `main/app_config_defaults.h`.

The firmware defaults to these ADC pins. Set these macros in `main/app_config.h` to override them:

```c
#define DEMO_TEMP_OUT_GPIO  1
#define DEMO_LIGHT_OUT_GPIO 2
```

`-1` disables the corresponding peripheral reading. Assigned pins must be distinct ESP32-S3 ADC1-capable GPIOs
and must not conflict with the existing I²C bus (SCL GPIO6 / SDA GPIO7, `pass/i2c_bus_monitor.h`). Firmware validates these conditions at
startup and disables invalid channels without substituting zero readings.

## Droplet deploy flow

Initial checkout:

```bash
mkdir -p /opt/cubesat-demo
cd /opt/cubesat-demo
git clone https://github.com/jka-1/CubeSat.git repo
cd repo
git checkout telemetry-fixes-addons
```

Deploy with backup:

```bash
cd /opt/cubesat-demo/repo
SERVICE_NAME=cubesat-telemetry.service \
EXPECTED_BRANCH=telemetry-fixes-addons \
./scripts/deploy-live.sh
```

The deploy script automatically:

- creates a backup under `/root/cubesat-live-backups/<timestamp>`
- copies `site/` into `/var/www/html`
- copies the bridge server, locked dependencies, recording modules, authentication modules and account-management tool into `/opt/cubesat-telemetry/`
- restarts `cubesat-telemetry.service`
- requires the bridge health check to pass before reporting success

Before deploying, configure a temporary lab command token in the service environment:

```ini
[Service]
Environment="COMMAND_TOKEN=replace-with-a-random-lab-token"
```

Use `systemctl edit cubesat-telemetry.service` to add the override, then run
`systemctl daemon-reload`. Communicate the token to the lab operator separately; do not commit it.

JWT website login is implemented locally but remains opt-in. Account roles, HTTPS requirements and private configuration steps are documented in [`telemetry-bridge/AUTHENTICATION.md`](telemetry-bridge/AUTHENTICATION.md). Enabling JWT does not replace `COMMAND_TOKEN`; operator hardware requests must satisfy both controls.

Opt-in HMAC-SHA256 firmware telemetry provenance is documented in [`telemetry-bridge/TELEMETRY_PROVENANCE.md`](telemetry-bridge/TELEMETRY_PROVENANCE.md). It uses a separate private key, a per-boot nonce and replay checks; the existing command token remains unchanged.

## Verification

Bridge readiness (safe for the local service check):

```bash
curl http://127.0.0.1:8080/healthz
```

The detailed `/health` response requires a JWT session when website login is enabled.

Live stream:

```bash
curl -N --max-time 5 http://localhost/telemetry/events
```

Inject a known-good test packet locally:

```bash
printf '%s\n' '4353000200010E3800DC130604D8000100000FB40FAA0F960FA000B4085203D4' | nc -u -w1 127.0.0.1 3333
printf '%s\n' '4353000303B380000A0000280FA3000A00320EE50EDF0E5C0E5D00610000A507' | nc -u -w1 127.0.0.1 3333
printf '%s\n' '4353000603B30A280A0000280FA3000A00320EE50EDF0E5C0E5D00610000A507000309C4060E138800000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000' | nc -u -w1 127.0.0.1 3333
```

When telemetry is working, health should show:

- `"telemetry_connected": true`
- `"command_ready": true`
- `"command_auth_configured": true`

## Command path

The bridge accepts:

- `POST /command`
- `POST /api/demo/command`

The bridge also accepts direct JSON I²C command payloads for firmware that exposes generic
register access over UDP:

```json
{"type":"i2c_read","addr":"0x08","reg":"0x20","len":1}
{"type":"i2c_write","addr":"0x40","reg":"0x05","data":["0x0A","0x00"]}
{"type":"sensor_control","sensor":"bms","enabled":false}
{"type":"sensor_control","sensor":"bms","enabled":true}
{"type":"mppt_acdrv_control","state":"acdrv1"}
{"type":"mppt_acdrv_control","state":"acdrv2"}
{"type":"mppt_acdrv_control","state":"disabled"}
{"type":"led_control","enabled":true}
{"type":"led_control","enabled":false}
```

Example local command test:

```bash
curl -X POST http://127.0.0.1:8080/command \
  -H 'Content-Type: application/json' \
  -H 'X-Command-Token: replace-with-the-lab-token' \
  -d '{"type":"i2c_read","addr":"0x08","reg":"0x20","len":1}'
```

Current branch note:

- ACDRV commands update only BQ25798 `REG12.DIS_ACDRV` and `REG13.EN_ACDRV1/2`, preserve unrelated
  bits, and require readback before reporting success. PACK voltage still requires physical measurement.
- The addressable RGB LED defaults to GPIO 38 for ESP32-S3-DevKitC-1 v1.1 and boots off. Initial
  board revisions use GPIO 48 and require changing `DEMO_RGB_LED_GPIO` before flashing.
- The command page now shows the live ESP32 UDP endpoint at the bottom once telemetry is seen.
- When sensor polling is paused, the dashboard keeps showing the last held values for that group
  until polling is resumed; the page now calls this out explicitly.

Important behavior:

- the bridge sends commands only to a fresh telemetry source by default
- firmware should keep the UDP socket open so the same source can receive commands
- commands become timed out when the ESP32 does not return a matching result within four seconds
- only BMS `0x08`, INA226 `0x40`, and MPPT `0x6B` are accepted by the structured debug interface
- raw command payloads and browser-selected target hosts remain intentionally unavailable
- a fixed command target can also be configured with:
  - `COMMAND_TARGET_HOST`
  - `COMMAND_TARGET_PORT`

## Lightweight Load INA226 bridge mode

The bridge also accepts the standalone Load-box test packet produced by
`ina226-load-test`. It is exactly 10 binary bytes containing five big-endian
registers:

```text
CCCC HHHH BBBB PPPP IIII
```

This packet updates only the dashboard's lower-right Load INA226. The bridge
uses calibration `CCCC` and `LOAD_INA226_SHUNT_OHMS` to decode current and
power; set that environment value to the confirmed load shunt resistance.

When the latest live endpoint uses this packet, an authenticated structured
read or write to address `0x40`, register `0x05`, is translated to the supplied
8-byte binary `IC` command. The 12-byte `IR` response is correlated to the
browser request and reports the hardware readback and driver error. Calibration
writes are limited to `0x0001` through `0x7FFF`. The bridge allows one command
at a time and retries a lost command once with the identical request ID and
payload; set `INA226_LOAD_COMMAND_RETRIES=0` to disable that retry.
The in-memory 16-bit request counter restarts with the bridge process, so reset
the MCU at the same time during this bench test to clear its stale-ID cache.

For a fixed command target that has not sent telemetry yet, also set:

```ini
Environment="COMMAND_PACKET_FORMAT=ina226-load-v1"
```

The default remains `json`, preserving the existing firmware command
path.

### Real INA226 packet acceptance test

After flashing `ina226-load-test` and deploying the bridge, run this on the
droplet while the ESP32 is powered:

```bash
cd /opt/cubesat-demo/repo/telemetry-bridge
npm run test:ina226-live
```

It waits up to 60 seconds for an actual 10-byte packet and prints both the five
raw registers and the decoded Load values. To also verify the reverse UDP path
with a non-destructive calibration-register read, supply the service's command
token without placing it on the command line:

```bash
read -rsp 'Command token: ' COMMAND_TOKEN; echo
export COMMAND_TOKEN
npm run test:ina226-live
unset COMMAND_TOKEN
```

The check exits nonzero if framing, decoding, or the optional command response
does not match the supplied INA226 driver protocol.

## Rollback

If a deploy breaks, use the backup printed by the deploy script:

```bash
/opt/cubesat-demo/repo/scripts/rollback-live.sh /root/cubesat-live-backups/<timestamp>
```

## Exact values already known

- service: `cubesat-telemetry.service`
- bridge UDP port: `3333`
- bridge HTTP port: `8080`
- magic word: `0x4353`
- current packet version: `0x0006`
- packet length: `55` words (`0x0001`-`0x0003` remain 16 words)
- update rate target: `1 Hz`
- shunt value : `100 ohms`

Important note on the shunt value:

For the new `0x0003` raw packet, the droplet resolves INA226 current and power using the packet's
calibration register and the server setting `PV_INA226_SHUNT_OHMS`. The default bridge decode
assumes `100` ohms. If telemetry values look physically wrong on the bench, re-check that the
confirmed shunt value is truly `100 Ω` and not `100 mΩ`.

## Current firmware status from `main/pass`

The `pass/` code on `origin/main` validates the current hardware-side I²C reads for:

- INA226 at `0x40`
- BQ76942 at `0x08`
- BQ25798 at `0x6B`

It also confirms the BMS cell register map starting at `0x14`, and the BQ25798 status reads at
registers `0x13` and `0x20`.

Current confirmed hardware mapping:

- INA226 `0x40` is the PV sensor
- dashboard BMS cells should show raw BQ76942 cells `1`, `2`, `3`, and `4`
- BQ25798 control is a switch between `ACDRV1` and `ACDRV2`
- BQ25798 register `0x20` bit names are:
  - bit 0: `VAC1_OVP_STAT`
  - bit 1: `VAC2_OVP_STAT`
  - bit 2: `CONV_OCP_STAT`
  - bit 3: `BAT_OCP_STAT`
  - bit 4: `IBUS_OCP_STAT`
  - bit 5: `VBAT_OVP_STAT`
  - bit 6: `VBUS_OVP_STAT`
  - bit 7: `BAT_REG_STAT`

That firmware is a validated bus monitor. This repo now defines a matching `0x0003` packet format
for it, so firmware can start streaming to the dashboard without waiting for an externally defined
packet.

## Legacy packet support

The bridge still supports versions 1 through 3 and 5 for older devices. The current firmware sends version 6.
