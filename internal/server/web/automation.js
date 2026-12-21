'use strict';
// The Automation page: schedules, rules and resource links.

const DAYS = [['Mon', 64], ['Tue', 32], ['Wed', 16], ['Thu', 8], ['Fri', 4], ['Sat', 2], ['Sun', 1]];
const withoutKey = address => (address || '').replace(/^\/api\/[^/]+/, '');
const two = n => String(n).padStart(2, '0');

// ---------- actions, used by schedules and rules ----------

function actionTargets() {
  return [['/groups/0/action', 'All lights'],
    ...byName(state.groups).map(([id, g]) => [`/groups/${id}/action`, g.name]),
    ...byName(state.lights).map(([id, l]) => [`/lights/${id}/state`, `Light: ${l.name}`])];
}

const sceneLabel = s => {
  const gid = groupForScene(s);
  return gid ? `${state.groups[gid].name}: ${s.name}` : s.name;
};

// actionKind recognises the simple actions. Anything else is 'custom'.
function actionKind(action) {
  const body = action.body || {};
  const keys = Object.keys(body).join();
  const known = action.method === 'PUT' && actionTargets().some(([address]) => address === action.address);
  if (known && keys === 'on') return body.on ? 'on' : 'off';
  if (known && (keys === 'on,bri' || keys === 'bri,on') && body.on) return 'bri';
  if (known && keys === 'scene' && state.scenes[body.scene]) return 'scene';
  return 'custom';
}

function describeAction(action) {
  const a = { ...action, address: withoutKey(action.address) };
  const target = actionTargets().find(([address]) => address === a.address)?.[1] || a.address;
  switch (actionKind(a)) {
    case 'on': return `${target}: turn on`;
    case 'off': return `${target}: turn off`;
    case 'bri': return `${target}: ${Math.round(a.body.bri / 254 * 100)}% brightness`;
    case 'scene': return `${target}: scene ${state.scenes[a.body.scene].name}`;
    default: return `${target}: ${JSON.stringify(a.body)}`;
  }
}

function actionEditor(initial, onRemove) {
  const a = initial ? { ...initial, address: withoutKey(initial.address) }
    : { address: '/groups/0/action', method: 'PUT', body: { on: true } };
  const kind = selectField('Do', [['on', 'Turn on'], ['off', 'Turn off'], ['bri', 'Turn on at a brightness'], ['scene', 'Apply a scene'], ['custom', 'Something else (JSON)']], actionKind(a));
  const targets = actionTargets();
  const target = selectField('To', targets, targets.some(([t]) => t === a.address) ? a.address : targets[0][0]);
  const bri = numberField('Brightness (%)', a.body?.bri ? Math.round(a.body.bri / 254 * 100) : 100, { min: 1, max: 100, step: 1 });
  const scene = selectField('Scene', byName(state.scenes).map(([id, s]) => [id, sceneLabel(s)]).sort((x, y) => x[1].localeCompare(y[1])), a.body?.scene);
  const address = textField('Address', a.address, { required: false, maxLength: 100 });
  const method = selectField('Method', ['PUT', 'POST', 'DELETE'], a.method);
  const body = field('Body', h('textarea', { rows: 3, spellcheck: false, value: JSON.stringify(a.body || {}) }));
  const update = () => {
    const custom = kind.input.value === 'custom';
    target.el.hidden = custom;
    bri.el.hidden = kind.input.value !== 'bri';
    scene.el.hidden = kind.input.value !== 'scene';
    address.el.hidden = method.el.hidden = body.el.hidden = !custom;
  };
  kind.input.onchange = update;
  update();
  const el = h('div.block', {}, [kind, target, bri, scene, address, method, body].map(f => f.el),
    onRemove && h('div.actions', {}, button('Remove action', () => { el.remove(); onRemove(); })));
  return {
    el,
    value: () => {
      if (kind.input.value === 'custom') {
        return { address: address.input.value.trim(), method: method.input.value, body: parseJSON(body.input.value) };
      }
      const bodies = {
        on: () => ({ on: true }),
        off: () => ({ on: false }),
        bri: () => ({ on: true, bri: Math.max(1, Math.round(Number(bri.input.value) / 100 * 254)) }),
        scene: () => {
          if (!scene.input.value) throw new Error('Choose a scene.');
          if (!target.input.value.startsWith('/groups/')) throw new Error('A scene can be applied to a room or group, not to one light.');
          return { scene: scene.input.value };
        },
      };
      return { address: target.input.value, method: 'PUT', body: bodies[kind.input.value]() };
    },
  };
}

// list edits any number of rows, each made by make(item, onRemove).
function list(title, addLabel, items, make) {
  const parts = [];
  const box = h('div.plain', { style: 'display:grid;gap:12px' });
  const add = item => {
    const part = make(item, () => parts.splice(parts.indexOf(part), 1));
    parts.push(part);
    box.append(part.el);
  };
  items.forEach(add);
  return { add, el: h('div', { style: 'display:grid;gap:12px' }, h('h3', {}, title), box, h('div.actions', {}, button(addLabel, () => add()))), value: () => parts.map(p => p.value()) };
}

// ---------- schedules ----------

// The bridge writes times as "2026-01-31T18:30:00", "W124/T18:30:00" (days as
// bits, Monday first), "PT00:10:00" (timer) or "R/PT00:10:00" (repeating
// timer), each optionally followed by "A00:15:00" for a random delay.
function parseTime(text = '') {
  const [, main, delay] = text.match(/^(.*?)(?:A(\d\d:\d\d:\d\d))?$/);
  const minutes = delay ? delay.split(':').reduce((t, n, i) => t + n * [60, 1, 1 / 60][i], 0) : 0;
  let m;
  if ((m = main.match(/^W(\d{1,3})\/T(\d\d:\d\d:\d\d)$/))) return { kind: 'weekly', days: Number(m[1]), time: m[2], minutes };
  if ((m = main.match(/^(R\/)?PT(\d\d:\d\d:\d\d)$/))) return { kind: m[1] ? 'repeat' : 'timer', time: m[2], minutes };
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(main)) return { kind: 'once', date: main, minutes };
  return { kind: 'custom' };
}

function describeTime(text) {
  const t = parseTime(text);
  const days = DAYS.filter(([, bit]) => t.days & bit).map(([name]) => name).join(', ');
  const main = {
    weekly: () => `${t.days === 127 ? 'Every day' : days} at ${t.time.replace(/:00$/, '')}`,
    once: () => `Once, ${t.date.replace('T', ' at ').replace(/:00$/, '')}`,
    timer: () => `Timer, ${t.time}`,
    repeat: () => `Every ${t.time}`,
    custom: () => text || 'No time set',
  }[t.kind]();
  return t.minutes ? `${main}, up to ${Math.round(t.minutes)} min later at random` : main;
}

function timeEditor(text) {
  const t = text ? parseTime(text) : { kind: 'weekly', days: 127, time: '22:00:00' };
  const kind = selectField('When', [['weekly', 'On chosen days'], ['once', 'Once'], ['timer', 'Timer'], ['repeat', 'Repeating timer'], ['custom', 'Other time pattern']], t.kind);
  const days = DAYS.map(([name, bit]) => ({ bit, ...checkField(name, t.kind !== 'weekly' || t.days & bit) }));
  const dayBox = h('fieldset', {}, h('legend', {}, 'Days'), h('div.days', {}, days.map(d => d.el)));
  const time = field('Time', h('input', { type: 'time', step: 1, value: t.kind === 'weekly' ? t.time : '22:00:00' }));
  const date = field('Date and time', h('input', { type: 'datetime-local', step: 1, value: t.date || '' }));
  const length = textField('Length (hh:mm:ss)', ['timer', 'repeat'].includes(t.kind) ? t.time : '00:10:00', { required: false, maxLength: 8 });
  const delay = numberField('Random delay of up to (minutes)', t.minutes ? Math.round(t.minutes) : 0, { min: 0, max: 1439, step: 1 });
  const custom = textField('Time pattern', text || '', { required: false, maxLength: 64 });
  const update = () => {
    const k = kind.input.value;
    dayBox.hidden = time.el.hidden = k !== 'weekly';
    date.el.hidden = k !== 'once';
    length.el.hidden = k !== 'timer' && k !== 'repeat';
    delay.el.hidden = k === 'custom';
    custom.el.hidden = k !== 'custom';
  };
  kind.input.onchange = update;
  update();
  const withSeconds = v => v.length === 5 || v.length === 16 ? `${v}:00` : v;
  return {
    fields: [kind.el, dayBox, time.el, date.el, length.el, delay.el, custom.el],
    // The bridge deletes these by itself after they ran, unless told not to.
    runsOnce: () => ['once', 'timer'].includes(kind.input.value),
    onKind: fn => { kind.input.addEventListener('change', fn); fn(); },
    value: () => {
      const k = kind.input.value;
      if (k === 'custom') {
        if (!custom.input.value.trim()) throw new Error('Enter a time pattern.');
        return custom.input.value.trim();
      }
      let main;
      if (k === 'weekly') {
        const bits = days.reduce((sum, d) => sum + (d.input.checked ? d.bit : 0), 0);
        if (!bits || !time.input.value) throw new Error('Choose a time and at least one day.');
        main = `W${String(bits).padStart(3, '0')}/T${withSeconds(time.input.value)}`;
      } else if (k === 'once') {
        if (!date.input.value) throw new Error('Choose a date and time.');
        main = withSeconds(date.input.value);
      } else {
        if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(length.input.value)) throw new Error('Enter the length as hh:mm:ss, such as 00:10:00.');
        main = `${k === 'repeat' ? 'R/' : ''}PT${length.input.value}`;
      }
      const m = Number(delay.input.value);
      return m > 0 ? `${main}A${two(Math.floor(m / 60))}:${two(m % 60)}:00` : main;
    },
  };
}

function editSchedule(id) {
  const old = id && { ...state.schedules[id] };
  if (old) old.command = { ...old.command, address: withoutKey(old.command?.address) };
  const name = textField('Name', old?.name);
  const description = textField('Description (optional)', old?.description, { required: false, maxLength: 64 });
  const time = timeEditor(old?.localtime || old?.time);
  const keep = checkField('Keep it after it has run', old ? old.autodelete === false : false);
  time.onKind(() => { keep.el.hidden = !time.runsOnce(); });
  const action = actionEditor(old?.command);
  jsonDialog({
    title: old ? `Edit ${old.name}` : 'New schedule', wide: true, action: old ? 'Save' : 'Create',
    fields: [name.el, ...time.fields, keep.el, action.el, description.el,
      h('p.muted', {}, `Times use the bridge's clock, which now says ${state.config.localtime?.replace('T', ' ') || 'nothing'} (${state.config.timezone || 'no time zone set'}).`)],
    build: () => {
      const command = action.value();
      const body = { name: name.input.value.trim(), description: description.input.value.trim(), localtime: time.value(), command };
      if (old) body.command = { ...old.command, ...command };
      else body.status = 'enabled';
      if (time.runsOnce()) body.autodelete = !keep.input.checked;
      return body;
    },
    save: body => saveItem('schedules', id, old, body),
  });
}

// ---------- rules ----------

const OPERATORS = [['eq', 'is'], ['gt', 'is above'], ['lt', 'is below'], ['dx', 'changes'], ['ddx', 'changed, after a delay'],
  ['stable', 'stays the same for'], ['not stable', 'does not stay the same for'], ['in', 'is within'], ['not in', 'is not within']];
const NO_VALUE = ['dx'];

function conditionAddresses() {
  return [
    ...Object.entries(state.sensors).flatMap(([id, s]) => Object.keys(s.state || {}).map(k => [`/sensors/${id}/state/${k}`, `${s.name}: ${k}`])),
    ...Object.entries(state.groups).flatMap(([id, g]) => ['any_on', 'all_on'].map(k => [`/groups/${id}/state/${k}`, `${g.name}: ${k}`])),
    ['/config/localtime', 'Time of day']];
}

function describeCondition(c) {
  const name = conditionAddresses().find(([a]) => a === c.address)?.[1] || c.address;
  const op = OPERATORS.find(([o]) => o === c.operator)?.[1] || c.operator;
  return `${name} ${op}${c.value === undefined ? '' : ` ${c.value}`}`;
}

function conditionEditor(c = {}, onRemove) {
  const address = textField('Address', c.address, { list: 'addresses', maxLength: 100, placeholder: '/sensors/1/state/daylight' });
  const operator = selectField('Test', OPERATORS, c.operator || 'eq');
  const value = textField('Value', c.value, { required: false, maxLength: 64 });
  const update = () => { value.input.disabled = NO_VALUE.includes(operator.input.value); };
  operator.input.onchange = update;
  update();
  const el = h('div.block', {}, h('div.trio', {}, address.el, operator.el, value.el),
    h('div.actions', {}, button('Remove condition', () => { el.remove(); onRemove(); })));
  return {
    el,
    value: () => {
      const out = { address: address.input.value.trim(), operator: operator.input.value };
      if (!NO_VALUE.includes(out.operator)) {
        if (value.input.value.trim() === '') throw new Error('Enter a value for each condition.');
        out.value = value.input.value.trim();
      }
      return out;
    },
  };
}

function editRule(id) {
  const old = id && state.rules[id];
  const name = textField('Name', old?.name);
  const conditions = list('When all of these are true', 'Add condition', old?.conditions || [], conditionEditor);
  const actions = list('Do', 'Add action', old?.actions || [undefined], actionEditor);
  const daylight = Object.entries(state.sensors).find(([, s]) => s.type === 'Daylight');
  const sun = light => {
    const address = `/sensors/${daylight[0]}/state/daylight`;
    conditions.add({ address, operator: 'eq', value: String(light) });
    conditions.add({ address, operator: 'dx' });
  };
  jsonDialog({
    title: old ? `Edit ${old.name}` : 'New rule', wide: true, action: old ? 'Save' : 'Create',
    fields: [name.el,
      daylight && h('div.actions', {}, button('At sunset', () => sun(false)), button('At sunrise', () => sun(true))),
      daylight && !daylight[1].config?.configured && h('p.warn', {}, 'Sunset and sunrise need your location. Set it first on the Sensors page, under Daylight.'),
      h('datalist', { id: 'addresses' }, conditionAddresses().map(([value, label]) => h('option', { value }, label))),
      conditions.el, actions.el],
    build: () => {
      const body = { name: name.input.value.trim(), conditions: conditions.value(), actions: actions.value() };
      if (!body.conditions.length || !body.actions.length) throw new Error('A rule needs at least one condition and one action.');
      if (!old) body.status = 'enabled';
      return body;
    },
    save: body => saveItem('rules', id, old, body),
  });
}

// ---------- resource links ----------

function editLink(id) {
  const old = id && state.resourcelinks[id];
  const name = textField('Name', old?.name);
  const description = textField('Description (optional)', old?.description, { required: false, maxLength: 64 });
  const classid = numberField('Class number', old?.classid ?? 1, { min: 0, max: 65535, step: 1, required: true });
  const links = field('Linked items, one per line', h('textarea', { rows: 6, spellcheck: false, placeholder: '/groups/1\n/schedules/2', value: (old?.links || []).join('\n') }));
  jsonDialog({
    title: old ? `Edit ${old.name}` : 'New resource link', action: old ? 'Save' : 'Create',
    fields: [h('p.muted', {}, 'Apps use resource links to remember which items on the bridge belong together. They do nothing by themselves.'),
      name.el, description.el, classid.el, links.el],
    build: () => {
      const body = {
        name: name.input.value.trim(), description: description.input.value.trim(), classid: Number(classid.input.value),
        links: links.input.value.split(/\s+/).filter(Boolean),
      };
      if (!old) body.type = 'Link';
      return body;
    },
    save: body => saveItem('resourcelinks', id, old, body),
  });
}

// ---------- page ----------

function automationPage() {
  const status = on => ({ status: on ? 'enabled' : 'disabled' });
  return [
    section('Schedules', button('New schedule', () => editSchedule(), 'new-schedule', 'primary'),
      rows(byName(state.schedules).map(([id, s]) => row(s.name, `${describeTime(s.localtime || s.time)} · ${describeAction(s.command || {})}`,
        enableSwitch(`c${id}-on`, s.name, s.status === 'enabled', `/schedules/${id}`, status),
        button('Edit', () => editSchedule(id), `c${id}-edit`),
        button('Delete', () => remove(`/schedules/${id}`, s.name, 'The schedule is removed from the bridge and cannot be restored.'), `c${id}-del`, 'danger'))),
      'No schedules yet. A schedule does something at a set time or after a timer.')),
    section('Rules', button('New rule', () => editRule(), 'new-rule', 'primary'),
      rows(byName(state.rules).map(([id, r]) => row(r.name,
        `When ${(r.conditions || []).map(describeCondition).join(' and ')} · ${(r.actions || []).map(describeAction).join(', ')}`,
        enableSwitch(`u${id}-on`, r.name, r.status === 'enabled', `/rules/${id}`, status),
        button('Edit', () => editRule(id), `u${id}-edit`),
        button('Delete', () => remove(`/rules/${id}`, r.name, 'The rule is removed from the bridge and cannot be restored.'), `u${id}-del`, 'danger'))),
      'No rules yet. A rule does something when a sensor changes, or at sunset or sunrise.')),
    section('Resource links', button('New resource link', () => editLink(), 'new-link'),
      rows(byName(state.resourcelinks).map(([id, l]) => row(l.name, [l.description, (l.links || []).join(', ')].filter(Boolean).join(' · '),
        button('Edit', () => editLink(id), `k${id}-edit`),
        button('Delete', () => remove(`/resourcelinks/${id}`, l.name, 'Only the link is removed. The linked items stay.'), `k${id}-del`, 'danger'))),
      'No resource links. Apps create these to group related items.')),
  ];
}
