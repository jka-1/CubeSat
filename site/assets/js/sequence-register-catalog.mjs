// Supported I²C reads for both register blocks and condition operands.
const groups = [
  ['0x08', 'bms', 'BMS / BQ76942', '', '14 16 18 1A 1C 1E 20 22 24 26 36 3A 68 3E', 'little'],
  ['0x6B', 'mppt', 'MPPT / BQ25798', '0F 10 12 13 14 1B 1C 1E 20 2E 2F 30 48', '31 33 35 37 39 3B 3D 41', 'big'],
  ['0x40', 'pv', 'PV / INA226', '', '00 01 02 03 04 05 06 07 FE FF', 'big'],
  ['0x44', 'ina226_0x44', 'INA226 (0x44)', '', '00 01 02 03 04 05 06 07 FE FF', 'big']
];

const ina226Names = { '0x01': 'Shunt voltage', '0x02': 'Bus voltage', '0x03': 'Power',
  '0x04': 'Current', '0x05': 'Calibration' };
const registerNames = {
  '0x40': ina226Names, '0x44': ina226Names,
  '0x08': { ...Object.fromEntries(Array.from({ length: 10 }, (_, index) =>
    [`0x${(0x14 + index * 2).toString(16).toUpperCase()}`, `Cell ${index + 1} voltage`])),
    '0x36': 'Pack pin voltage', '0x68': 'Internal temperature' },
  '0x6B': { '0x13': 'Charger control 4', '0x20': 'Fault status', '0x2E': 'ADC control',
    '0x31': 'IBUS', '0x33': 'IBAT', '0x35': 'VBUS', '0x37': 'VAC1',
    '0x3B': 'VBAT', '0x3D': 'VSYS', '0x41': 'Die temperature' }
};

export const READABLE_REGISTERS = Object.freeze(groups.flatMap(([addr, group, device, one, two, endian]) => [
  ...one.split(' ').filter(Boolean).map((reg) => ({ addr, group, device, reg: `0x${reg}`, len: 1, endian })),
  ...two.split(' ').filter(Boolean).map((reg) => ({ addr, group, device, reg: `0x${reg}`, len: 2, endian }))
].map((item) => Object.freeze({ ...item, id: `${item.addr}:${item.reg}`, label: [item.device, item.reg, registerNames[item.addr]?.[item.reg]].filter(Boolean).join(" \u00b7 ") }))));
