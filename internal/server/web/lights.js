'use strict';
// The Rooms and Lights pages.

const ROOM_CLASSES = ['Living room', 'Kitchen', 'Dining', 'Bedroom', 'Kids bedroom', 'Bathroom', 'Nursery',
  'Recreation', 'Office', 'Gym', 'Hallway', 'Toilet', 'Front door', 'Garage', 'Terrace', 'Garden', 'Driveway', 'Carport', 'Other'];

let fade = ''; // transition time in tenths of a second, or '' for the bridge's default

const withFade = body => fade === '' ? body : { ...body, transitiontime: Number(fade) };

function fadeSelect() {
  const el = h('select', { id: 'fade', onchange: event => { fade = event.target.value; } },
    [['', 'Default'], ['0', 'None'], ['10', '1 second'], ['30', '3 seconds'], ['100', '10 seconds'], ['600', '1 minute'], ['6000', '10 minutes']]
      .map(([v, t]) => h('option', { value: v }, t)));
  el.value = fade;
  return h('label.inline', {}, 'Fade', el);
}

function editGroup(id) {
  const group = id && state.groups[id];
  const name = textField('Name', group?.name);
  const type = selectField('Type', ['Room', 'Group'], 'Room');
  const cls = selectField('Room type', ROOM_CLASSES, group?.class || 'Living room');
  const lights = lightPicker(group?.lights || []);
  const isRoom = () => group ? group.type === 'Room' : type.input.value === 'Room';
  const update = () => {
    cls.el.hidden = !isRoom();
    // The bridge allows each light in one room only.
    lights.disable(!isRoom() ? [] : Object.entries(state.groups)
      .filter(([gid, g]) => g.type === 'Room' && gid !== id).flatMap(([, g]) => g.lights));
  };
  type.input.onchange = update;
  update();
  openDialog({
    title: group ? `Edit ${group.name}` : 'New room or group',
    fields: [name.el, !group && type.el, cls.el, lights.el,
      h('p.muted', {}, 'A light can be in one room only, but in any number of groups. Lights that are already in another room are greyed out.')].filter(Boolean),
    action: group ? 'Save' : 'Create',
    save: () => {
      const body = { name: name.input.value.trim(), lights: lights.value() };
      if (isRoom()) body.class = cls.input.value;
      else if (!body.lights.length) { toast('Choose at least one light.'); return false; }
      if (group) return change('PUT', `/groups/${id}`, body, 'Saved');
      return change('POST', '/groups', { ...body, type: isRoom() ? 'Room' : 'LightGroup' }, `Created ${body.name}`);
    },
  });
}

function colorOf(s) {
  if (!s.on) return 'transparent';
  if (s.colormode === 'ct' || !('hue' in s)) {
    const warm = Math.min(1, Math.max(0, ((s.ct ?? 366) - 153) / 347));
    return `rgb(255 ${Math.round(250 - 70 * warm)} ${Math.round(240 - 140 * warm)})`;
  }
  return `hsl(${s.hue / 65535 * 360} 100% ${100 - s.sat / 254 * 50}%)`;
}

function slider({ id, label, min, max, value, format, cls, disabled, send }) {
  const out = h('output', {}, format(value));
  const input = h(cls ? `input.tint.${cls}` : 'input', { type: 'range', id, min, max, disabled });
  input.value = value;
  input.oninput = () => { lastInput = Date.now(); out.textContent = format(input.value); };
  input.onchange = () => { lastInput = 0; send(Number(input.value)); };
  return h('div.slider', {}, h('label', { htmlFor: id }, label), input, out);
}

// controls draws sliders for whatever the light or group supports.
function controls(key, s, on, path) {
  const send = prop => value => change('PUT', path, withFade({ [prop]: value }));
  const percent = v => `${Math.max(1, Math.round(v / 254 * 100))}%`;
  const disabled = !on;
  return [
    'bri' in s && slider({ id: `${key}-bri`, label: 'Brightness', min: 1, max: 254, value: s.bri, format: percent, disabled, send: send('bri') }),
    'ct' in s && slider({ id: `${key}-ct`, label: 'White tone', min: 153, max: 500, value: s.ct || 366, cls: 'ct', format: v => `${Math.round(10000 / v) * 100}K`, disabled, send: send('ct') }),
    'hue' in s && slider({ id: `${key}-hue`, label: 'Color', min: 0, max: 65535, value: s.hue, cls: 'hue', format: v => `${Math.round(v / 65535 * 360)}°`, disabled, send: send('hue') }),
    'sat' in s && slider({ id: `${key}-sat`, label: 'Saturation', min: 0, max: 254, value: s.sat, format: v => `${Math.round(v / 254 * 100)}%`, disabled, send: send('sat') }),
  ];
}

const toggle = (id, name, on, path) => h('input', {
  type: 'checkbox', role: 'switch', id, checked: on, 'aria-label': `${name} on`,
  onchange: event => change('PUT', path, withFade({ on: event.target.checked })),
});

// effects draws the buttons for blinking and the color loop.
function effects(key, name, s, on, path) {
  const looping = s.effect === 'colorloop';
  return [
    button('Blink once', () => change('PUT', path, { alert: 'select' }, `${name} should blink once`), `${key}-blink`),
    s.alert === 'lselect'
      ? button('Stop blinking', () => change('PUT', path, { alert: 'none' }), `${key}-lblink`)
      : button('Blink for 15 s', () => change('PUT', path, { alert: 'lselect' }, `${name} should blink for 15 seconds`), `${key}-lblink`),
    'effect' in s && h('button', {
      type: 'button', id: `${key}-loop`, disabled: !on, 'aria-pressed': String(looping),
      onclick: () => change('PUT', path, { effect: looping ? 'none' : 'colorloop' }),
    }, looping ? 'Stop color loop' : 'Color loop'),
  ];
}

function roomCard([id, g]) {
  const on = g.state?.any_on ?? g.action.on;
  const path = `/groups/${id}/action`;
  const off = g.lights.filter(l => state.lights[l] && !state.lights[l].state.reachable);
  const scenes = byName(state.scenes).filter(([, s]) => groupForScene(s) === id);
  return h('article.card', {},
    h('div.head', {},
      h('span.dot', { style: `background:${colorOf({ ...g.action, on })}` }),
      h('div', {}, h('h2', {}, g.name), h('p.muted', {}, id === '0' ? plural(g.lights.length, 'light') : lightNames(g.lights) || 'No lights')),
      toggle(`g${id}-on`, g.name, on, path)),
    off.length > 0 && h('p.warn', {}, off.length === g.lights.length ? 'No lights reachable. Check that they have power.' : `Not reachable: ${lightNames(off)}`),
    controls(`g${id}`, g.action, on, path),
    scenes.length > 0 && h('div', {}, h('h3', {}, 'Scenes'),
      h('div.actions', {}, scenes.map(([sid, s]) => h('button', { id: `r-${sid}`, onclick: () => recall(sid, s) }, s.name)))),
    h('div.actions', {}, effects(`g${id}`, g.name, g.action, on, path)),
    id !== '0' && h('div.actions', {},
      h('button', { id: `g${id}-edit`, onclick: () => editGroup(id) }, 'Edit'),
      h('button.danger', { id: `g${id}-del`, onclick: () => remove(`/groups/${id}`, g.name, 'The lights stay on the bridge. Only this grouping is removed.') }, 'Delete')));
}

// allLights is group 0, which the bridge leaves out of its list. It shows the
// settings of a light that is on, if there is one.
function allLights() {
  const lights = Object.values(state.lights);
  const shown = lights.find(l => l.state.on) || lights[0];
  return ['0', { name: 'All lights', lights: Object.keys(state.lights), action: shown.state, state: { any_on: lights.some(l => l.state.on) } }];
}

function lightCard([id, l]) {
  const s = l.state;
  const path = `/lights/${id}/state`;
  return h('article.card', {},
    h('div.head', {},
      h('span.dot', { style: `background:${colorOf(s)}` }),
      h('div', {}, h('h2', {}, l.name), h('p.muted', {}, `${l.type} · ${l.modelid}`)),
      toggle(`l${id}-on`, l.name, s.on, path)),
    !s.reachable && h('p.warn', {}, 'Not reachable. Check that it has power.'),
    controls(`l${id}`, s, s.on, path),
    h('div.actions', {}, effects(`l${id}`, l.name, s, s.on, path)),
    h('div.actions', {},
      h('button', { id: `l${id}-name`, onclick: () => rename(`/lights/${id}`, l.name) }, 'Rename'),
      h('button.danger', { id: `l${id}-del`, onclick: () => remove(`/lights/${id}`, l.name, 'The light is unpaired from the bridge and removed from its room and scenes. To use it again you must search for it.') }, 'Delete')));
}

// searchResult describes what the bridge found in its last search.
async function searchResult(kind) {
  const { lastscan, ...found } = await api('GET', `/${kind}/new`);
  if (lastscan === 'active') return 'Searching now…';
  const names = Object.values(found).map(x => x.name).join(', ') || 'nothing new';
  return lastscan === 'none' ? 'No search since the bridge started.' : `Last search (${lastscan.replace('T', ' ')} UTC) found: ${names}.`;
}

async function searchDialog(kind) {
  const last = h('p.muted', {}, 'Reading the last search…');
  const serials = kind === 'lights' && textField('Serial numbers (optional)', '', { required: false, maxLength: 100, placeholder: '45AF34, 543636' });
  openDialog({
    title: `Search for new ${kind}`,
    fields: [last, serials && serials.el,
      serials && h('p.muted', {}, 'Enter the 6 characters printed on a light if a normal search does not find it. Up to 10.'),
      serials && h('div.actions', {}, button('Touchlink instead', () => change('PUT', '/config', { touchlink: true }, 'Looking for a light within 30 cm of the bridge')))],
    action: 'Search',
    save: () => {
      const ids = serials ? serials.input.value.toUpperCase().split(/[\s,]+/).filter(Boolean) : [];
      if (ids.length > 10 || ids.some(id => !/^[0-9A-F]{6}$/.test(id))) throw new Error('Each serial number has 6 characters, 0-9 and A-F. Enter 10 at most.');
      return change('POST', `/${kind}`, ids.length ? { deviceid: ids } : undefined, `Searching for about a minute. New ${kind} will appear here.`);
    },
  });
  last.textContent = await searchResult(kind).catch(err => err.message);
}

const roomsPage = () => [
  h('div.bar', {}, fadeSelect(), h('button.primary', { id: 'new-group', onclick: () => editGroup() }, 'New room or group')),
  h('div.grid', {}, (Object.keys(state.lights).length ? [allLights()] : []).concat(byName(state.groups)).map(roomCard))];

const lightsPage = () => [
  h('div.bar', {}, fadeSelect(), h('button.primary', { id: 'search', onclick: () => searchDialog('lights') }, 'Search for new lights')),
  h('div.grid', {}, byName(state.lights).map(lightCard))];
