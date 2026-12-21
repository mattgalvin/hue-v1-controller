'use strict';
// The Sensors page.

// Sensors that software can create, with the state each one holds.
const CLIP_TYPES = {
  CLIPGenericFlag: ['On/off flag', { flag: false }],
  CLIPGenericStatus: ['Status number', { status: 0 }],
  CLIPSwitch: ['Switch', { buttonevent: 0 }],
  CLIPOpenClose: ['Open/close contact', { open: false }],
  CLIPPresence: ['Presence', { presence: false }],
  CLIPTemperature: ['Temperature (hundredths of °C)', { temperature: 2000 }],
  CLIPHumidity: ['Humidity (hundredths of %)', { humidity: 5000 }],
};
// The bridge or the sensor sets these itself.
const FIXED_CONFIG = ['reachable', 'configured', 'pending', 'sensitivitymax', 'lat', 'long'];
const CONFIG_LABELS = {
  on: 'On', sunriseoffset: 'Sunrise offset (minutes)', sunsetoffset: 'Sunset offset (minutes)',
  battery: 'Battery (%)', url: 'Web address', ledindication: 'LED indication', usertest: 'Test mode',
};

const describeValues = obj => Object.entries(obj || {})
  .filter(([k, v]) => k !== 'lastupdated' && v !== null).map(([k, v]) => `${k}: ${v}`).join(', ');

// valueFields makes one input for each simple value. changes returns those edited.
function valueFields(values, labels = {}) {
  const parts = Object.entries(values).filter(([, v]) => ['boolean', 'number', 'string'].includes(typeof v)).map(([key, v]) => {
    const label = labels[key] || key;
    if (typeof v === 'boolean') { const f = checkField(label, v); return { key, v, el: f.el, get: () => f.input.checked }; }
    if (typeof v === 'number') {
      const f = numberField(label, v, { required: true });
      return { key, v, el: f.el, get: () => Number(f.input.value) };
    }
    const f = textField(label, v, { required: false, maxLength: 64 });
    return { key, v, el: f.el, get: () => f.input.value };
  });
  return {
    els: parts.map(p => p.el),
    changes: () => Object.fromEntries(parts.map(p => [p.key, p.get(), p.v]).filter(([, now, was]) => now !== was).map(([k, now]) => [k, now])),
  };
}

// coordinate writes 40.7128 as "040.7128N", the form the bridge expects.
function coordinate(text, max, positive, negative) {
  const n = Number(text);
  if (text.trim() === '' || !Number.isFinite(n) || Math.abs(n) > max) throw new Error(`Enter a number from -${max} to ${max}.`);
  return Math.abs(n).toFixed(4).padStart(8, '0') + (n < 0 ? negative : positive);
}

function sensorSettings(id, sensor) {
  const daylight = sensor.type === 'Daylight';
  const config = valueFields(Object.fromEntries(Object.entries(sensor.config || {}).filter(([k]) => !FIXED_CONFIG.includes(k))), CONFIG_LABELS);
  const lat = daylight && textField('Latitude', '', { required: false, placeholder: 'For example 40.71' });
  const long = daylight && textField('Longitude', '', { required: false, placeholder: 'For example -74.01' });
  openDialog({
    title: `Settings for ${sensor.name}`,
    fields: [
      daylight && h('p.muted', {}, `The bridge works out sunrise and sunset from your location. ${sensor.config?.configured ? 'A location is set. The bridge does not show it.' : 'No location is set yet.'} Use minus for south and west.`),
      lat && lat.el, long && long.el, ...config.els],
    save: () => {
      const body = config.changes();
      if (daylight && (lat.input.value.trim() || long.input.value.trim())) {
        body.lat = coordinate(lat.input.value, 90, 'N', 'S');
        body.long = coordinate(long.input.value, 180, 'E', 'W');
      }
      if (!Object.keys(body).length) return true;
      return change('PUT', `/sensors/${id}/config`, body, 'Saved');
    },
  });
}

function sensorState(id, sensor) {
  const known = CLIP_TYPES[sensor.type]?.[1] || {};
  const current = Object.fromEntries(Object.entries({ ...known, ...sensor.state }).filter(([k]) => k !== 'lastupdated')
    .map(([k, v]) => [k, v ?? known[k]]));
  const values = valueFields(current);
  openDialog({
    title: `Set ${sensor.name}`,
    fields: [h('p.muted', {}, 'Rules that use this sensor react to the change.'), ...values.els],
    action: 'Set',
    save: () => {
      const body = values.changes();
      return !Object.keys(body).length || change('PUT', `/sensors/${id}/state`, body, 'Set');
    },
  });
}

function newSensor() {
  const name = textField('Name');
  const type = selectField('Type', Object.entries(CLIP_TYPES).map(([t, [label]]) => [t, label]));
  const uniqueid = `hue-v1-controller-${Date.now()}`;
  jsonDialog({
    title: 'New software sensor', action: 'Create',
    fields: [h('p.muted', {}, 'A software sensor holds a value that you or a program can set, and that rules can react to. To add a physical sensor, search for it instead.'),
      name.el, type.el],
    build: () => ({
      name: name.input.value.trim(), type: type.input.value, modelid: 'software', manufacturername: 'hue-v1-controller',
      swversion: '1.0', uniqueid,
    }),
    save: body => saveItem('sensors', null, null, body),
  });
}

const sensorsPage = () => [
  bar(plural(Object.keys(state.sensors).length, 'sensor'),
    button('Search for new sensors', () => searchDialog('sensors'), 'search-sensors'),
    button('New software sensor', newSensor, 'new-sensor', 'primary')),
  rows(byName(state.sensors).map(([id, s]) => row(s.name, [s.type, describeValues(s.state) || 'no value yet', s.config?.reachable === false && 'not reachable',
    s.type === 'Daylight' && !s.config?.configured && 'location not set'].filter(Boolean).join(' · '),
    'on' in (s.config || {}) && enableSwitch(`n${id}-on`, s.name, s.config.on, `/sensors/${id}/config`, on => ({ on })),
    s.type.startsWith('CLIP') && button('Set value', () => sensorState(id, s), `n${id}-state`),
    button('Settings', () => sensorSettings(id, s), `n${id}-config`),
    button('Rename', () => rename(`/sensors/${id}`, s.name), `n${id}-name`),
    // Daylight is built into the bridge.
    s.type !== 'Daylight' && button('Delete', () => remove(`/sensors/${id}`, s.name, 'The sensor is removed from the bridge. Rules that use it stop working.'), `n${id}-del`, 'danger'))),
  'The bridge has no sensors.')];
