'use strict';

const $ = id => document.getElementById(id);
const POLL_MS = 10000;
const ROOM_CLASSES = ['Living room', 'Kitchen', 'Dining', 'Bedroom', 'Kids bedroom', 'Bathroom', 'Nursery',
  'Recreation', 'Office', 'Gym', 'Hallway', 'Toilet', 'Front door', 'Garage', 'Terrace', 'Garden', 'Driveway', 'Carport', 'Other'];

let state = null;      // last state read from the bridge
let stateText = '';
let lastInput = 0;     // when a slider last moved, so polling does not fight it
let toastTimer;

// ---------- helpers ----------

// h('button.primary', {onclick}, 'Save') creates an element. Text is never parsed as HTML.
function h(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag);
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (k in el) el[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}

const byName = obj => Object.entries(obj || {})
  .sort(([, a], [, b]) => a.name.localeCompare(b.name, undefined, { numeric: true }));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const lightNames = ids => ids.map(id => state.lights[id]?.name || `Light ${id}`).join(', ');
const sameLights = (a, b) => a.length === b.length && a.every(id => b.includes(id));
const groupForScene = scene => Object.keys(state.groups).find(id => sameLights(state.groups[id].lights, scene.lights || []));

function toast(message) {
  const el = $('toast');
  el.textContent = message;
  if (el.matches(':popover-open')) el.hidePopover(); // reopen above any dialog
  el.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.hidePopover(), 5000);
}

async function api(method, path, body) {
  let resp;
  try {
    resp = await fetch('/api' + path, { method, body: body && JSON.stringify(body) });
  } catch {
    throw new Error('The controller is not running. Start it again, then reload this page.');
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `Request failed (${resp.status})`);
  return data;
}

async function refresh() {
  try {
    const next = await api('GET', '/state');
    $('problem').hidden = true;
    const text = JSON.stringify(next);
    if (text === stateText) return;
    state = next;
    stateText = text;
    render();
  } catch (err) {
    $('problem').textContent = err.message;
    $('problem').hidden = false;
  }
}

// change sends one update, then rereads the bridge so the page shows what really happened.
async function change(method, path, body, done) {
  try {
    await api(method, path, body);
    if (done) toast(done);
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  } finally {
    stateText = ''; // redraw even if nothing changed, to reset a refused control
    await refresh();
  }
}

// ---------- dialogs ----------

// openDialog shows a form. save returns true when the dialog may close.
function openDialog({ title, fields = [], action, danger, save }) {
  const submit = h(danger ? 'button.primary.danger' : 'button.primary', { type: 'submit' }, action);
  $('form').replaceChildren(
    h('h2', { id: 'dialog-title' }, title), ...fields,
    h('div.actions', {}, h('button', { type: 'button', onclick: () => $('dialog').close() }, 'Cancel'), submit));
  $('dialog').setAttribute('aria-labelledby', 'dialog-title');
  $('form').onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    if (await save()) $('dialog').close();
    submit.disabled = false;
  };
  $('dialog').showModal();
}

const textField = (label, value = '') => {
  const input = h('input', { type: 'text', value, required: true, maxLength: 32, autocomplete: 'off' });
  return { input, el: h('label.field', {}, label, input) };
};
const selectField = (label, options, value) => {
  const input = h('select', {}, options.map(o => h('option', { value: o }, o)));
  if (value) input.value = value;
  return { input, el: h('label.field', {}, label, input) };
};

function lightPicker(selected) {
  const boxes = byName(state.lights).map(([id, l]) => {
    const box = h('input', { type: 'checkbox', value: id, checked: selected.includes(id) });
    return { box, el: h('label', {}, box, l.name) };
  });
  return {
    el: h('fieldset', {}, h('legend', {}, 'Lights'), boxes.map(b => b.el)),
    value: () => boxes.filter(b => b.box.checked && !b.box.disabled).map(b => b.box.value),
    disable: ids => boxes.forEach(b => { b.box.disabled = ids.includes(b.box.value); }),
  };
}

function rename(path, name) {
  const field = textField('Name', name);
  openDialog({
    title: `Rename ${name}`, fields: [field.el], action: 'Rename',
    save: () => change('PUT', path, { name: field.input.value.trim() }, 'Renamed'),
  });
}

function remove(path, name, consequence) {
  openDialog({
    title: `Delete ${name}?`, fields: [h('p', {}, consequence)], action: 'Delete', danger: true,
    save: () => change('DELETE', path, undefined, `Deleted ${name}`),
  });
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

function newScene() {
  const name = textField('Name');
  const lights = lightPicker([]);
  const groups = byName(state.groups);
  const fill = h('div.actions', {}, groups.map(([, g]) => h('button', {
    type: 'button',
    onclick: () => lights.el.querySelectorAll('input').forEach(b => { b.checked = g.lights.includes(b.value); }),
  }, g.name)));
  openDialog({
    title: 'New scene',
    fields: [h('p.muted', {}, 'Saves how the chosen lights are set right now.'), name.el, groups.length > 0 && fill, lights.el].filter(Boolean),
    action: 'Create',
    save: () => {
      const ids = lights.value();
      if (!ids.length) { toast('Choose at least one light.'); return false; }
      return change('POST', '/scenes', { name: name.input.value.trim(), lights: ids, recycle: false }, 'Scene created');
    },
  });
}

function overwriteScene(id, scene) {
  openDialog({
    title: `Overwrite ${scene.name}?`,
    fields: [h('p', {}, 'The scene will be replaced by how its lights are set right now. The old settings cannot be restored.')],
    action: 'Overwrite', danger: true,
    save: () => change('PUT', `/scenes/${id}`, { storelightstate: true }, 'Scene updated'),
  });
}

// ---------- controls ----------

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
  const send = prop => value => change('PUT', path, { [prop]: value });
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
  onchange: event => change('PUT', path, { on: event.target.checked }),
});

function recall(id, scene) {
  // Group 0 is every light; the bridge changes only the ones in the scene.
  return change('PUT', `/groups/${groupForScene(scene) || 0}/action`, { scene: id }, `${scene.name} applied`);
}

// ---------- pages ----------

function roomCard([id, g]) {
  const on = g.state?.any_on ?? g.action.on;
  const path = `/groups/${id}/action`;
  const off = g.lights.filter(l => state.lights[l] && !state.lights[l].state.reachable);
  const scenes = byName(state.scenes).filter(([, s]) => groupForScene(s) === id);
  return h('article.card', {},
    h('div.head', {},
      h('span.dot', { style: `background:${colorOf({ ...g.action, on })}` }),
      h('div', {}, h('h2', {}, g.name), h('p.muted', {}, lightNames(g.lights) || 'No lights')),
      toggle(`g${id}-on`, g.name, on, path)),
    off.length > 0 && h('p.warn', {}, off.length === g.lights.length ? 'No lights reachable. Check that they have power.' : `Not reachable: ${lightNames(off)}`),
    controls(`g${id}`, g.action, on, path),
    scenes.length > 0 && h('div', {}, h('h3', {}, 'Scenes'),
      h('div.actions', {}, scenes.map(([sid, s]) => h('button', { id: `r-${sid}`, onclick: () => recall(sid, s) }, s.name)))),
    h('div.actions', {},
      h('button', { id: `g${id}-edit`, onclick: () => editGroup(id) }, 'Edit'),
      h('button.danger', { id: `g${id}-del`, onclick: () => remove(`/groups/${id}`, g.name, 'The lights stay on the bridge. Only this grouping is removed.') }, 'Delete')));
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
    h('div.actions', {},
      h('button', { id: `l${id}-id`, onclick: () => change('PUT', path, { alert: 'select' }, `${l.name} should blink once`) }, 'Identify'),
      h('button', { id: `l${id}-name`, onclick: () => rename(`/lights/${id}`, l.name) }, 'Rename'),
      h('button.danger', { id: `l${id}-del`, onclick: () => remove(`/lights/${id}`, l.name, 'The light is unpaired from the bridge and removed from its room and scenes. To use it again you must search for it.') }, 'Delete')));
}

function sceneRow([id, s]) {
  return h('li', {},
    h('div', {}, s.name),
    h('div.actions', {},
      h('button', { id: `s-${id}-on`, onclick: () => recall(id, s) }, 'Apply'),
      h('button', { id: `s-${id}-name`, onclick: () => rename(`/scenes/${id}`, s.name) }, 'Rename'),
      h('button', { id: `s-${id}-save`, onclick: () => overwriteScene(id, s) }, 'Overwrite'),
      h('button.danger', { id: `s-${id}-del`, onclick: () => remove(`/scenes/${id}`, s.name, 'The scene is removed from the bridge and cannot be restored.') }, 'Delete')));
}

function sceneSections() {
  const sections = new Map();
  for (const entry of byName(state.scenes)) {
    const gid = groupForScene(entry[1]);
    const title = gid ? state.groups[gid].name : lightNames(entry[1].lights || []) || 'No lights';
    sections.set(title, [...(sections.get(title) || []), entry]);
  }
  return [...sections].sort(([a], [b]) => a.localeCompare(b)).map(([title, scenes]) =>
    h('section.section', {}, h('div.bar', {}, h('h2', {}, title)), h('ul.rows', {}, scenes.map(sceneRow))));
}

function readOnlyList(title, items, describe) {
  const entries = byName(items);
  return h('section.section', {}, h('div.bar', {}, h('h2', {}, title)),
    entries.length
      ? h('ul.rows', {}, entries.map(([, x]) => h('li', {}, h('div', {}, x.name, h('p.muted', {}, describe(x))))))
      : h('p.muted', {}, `The bridge has no ${title.toLowerCase()}.`));
}

const values = obj => Object.entries(obj || {}).filter(([k, v]) => k !== 'lastupdated' && v !== null).map(([k, v]) => `${k}: ${v}`).join(', ');

const pages = {
  rooms: () => [
    h('div.bar', {}, h('p.muted', {}, 'Rooms and groups'),
      h('button.primary', { id: 'new-group', onclick: () => editGroup() }, 'New room or group')),
    h('div.grid', {}, byName(state.groups).map(roomCard))],
  lights: () => [
    h('div.bar', {}, h('p.muted', {}, plural(Object.keys(state.lights).length, 'light')),
      h('button.primary', { id: 'search', onclick: () => change('POST', '/lights', undefined, 'Searching for about a minute. New lights will appear here.') }, 'Search for new lights')),
    h('div.grid', {}, byName(state.lights).map(lightCard))],
  scenes: () => [
    h('div.bar', {}, h('p.muted', {}, plural(Object.keys(state.scenes).length, 'scene')),
      h('button.primary', { id: 'new-scene', onclick: newScene }, 'New scene')),
    sceneSections()].flat(),
  more: () => [
    readOnlyList('Sensors', state.sensors, s => [s.type, values(s.state)].filter(Boolean).join(' · ')),
    readOnlyList('Schedules', state.schedules, s => [s.localtime || s.time, s.status, s.description].filter(Boolean).join(' · ')),
    readOnlyList('Rules', state.rules, r => `${r.status} · ${plural(r.conditions?.length || 0, 'condition')}, ${plural(r.actions?.length || 0, 'action')}`)],
};

function render() {
  if (!state) return;
  const page = pages[location.hash.slice(1)] ? location.hash.slice(1) : 'rooms';
  const c = state.config;
  $('bridge').textContent = `${c.name} · ${c.ipaddress} · software ${c.swversion} · API ${c.apiversion}`;
  document.querySelectorAll('nav a').forEach(a => {
    if (a.hash === '#' + page) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const focused = document.activeElement?.id;
  $('main').replaceChildren(...pages[page]());
  if (focused && $('main').contains($(focused))) $(focused).focus({ preventScroll: true });
}

addEventListener('hashchange', render);
setInterval(() => {
  if (!document.hidden && !$('dialog').open && Date.now() - lastInput > POLL_MS) refresh();
}, POLL_MS);
refresh();
