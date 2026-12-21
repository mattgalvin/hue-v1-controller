'use strict';
// Shared helpers. The scripts are loaded in the order listed in index.html.

const $ = id => document.getElementById(id);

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
    if (k in el && k !== 'list') el[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}

const button = (label, onclick, id, cls) => h(cls ? `button.${cls}` : 'button', { type: 'button', onclick, id: id || '' }, label);

const byName = obj => Object.entries(obj || {})
  .sort(([, a], [, b]) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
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
    state = next;
    // Clocks move on every read, so they do not count as a change to redraw for.
    const text = JSON.stringify({
      ...next, config: { ...next.config, UTC: 0, localtime: 0 }, apps: next.apps.map(a => a.id),
    });
    if (text === stateText) return;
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
function openDialog({ title, fields = [], action, danger, save, wide }) {
  const submit = h(danger ? 'button.primary.danger' : 'button.primary', { type: 'submit' }, action || 'Save');
  $('form').replaceChildren(
    h('h2', { id: 'dialog-title' }, title), ...fields.filter(Boolean),
    h('div.actions', {}, h('button', { type: 'button', onclick: () => $('dialog').close() }, 'Cancel'), submit));
  $('dialog').setAttribute('aria-labelledby', 'dialog-title');
  $('form').onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      if (await save()) $('dialog').close();
    } catch (err) {
      toast(err.message); // something in the form is not valid
    }
    submit.disabled = false;
  };
  $('dialog').classList.toggle('wide', !!wide);
  if (!$('dialog').open) $('dialog').showModal();
}

// jsonDialog is openDialog plus an "Edit as JSON" switch. build turns the form
// into a request body, and throws if the form is not valid.
function jsonDialog({ build, save, fields, ...rest }) {
  const text = h('textarea', { rows: 12, spellcheck: false, 'aria-label': 'JSON' });
  const form = h('fieldset.plain', {}, fields.filter(Boolean));
  const box = h('input', { type: 'checkbox', id: 'as-json' });
  text.hidden = true;
  box.onchange = () => {
    if (box.checked) {
      try {
        text.value = JSON.stringify(build(), null, 2);
      } catch (err) {
        box.checked = false;
        toast(err.message);
        return;
      }
    }
    form.hidden = form.disabled = box.checked;
    text.hidden = !box.checked;
  };
  openDialog({
    ...rest,
    fields: [form, text, h('label.check', {}, box, 'Edit as JSON')],
    save: () => save(box.checked ? parseJSON(text.value) : build()),
  });
}

function parseJSON(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (err) {
    throw new Error(`Not valid JSON: ${err.message}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object, starting with {');
  return value;
}

// stable is JSON with sorted keys, to compare values.
const stable = value => JSON.stringify(value, (k, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v);

// saveItem creates an item, or sends only what changed in an existing one.
function saveItem(collection, id, original, body) {
  if (!body.description && !original?.description) delete body.description;
  if (!id) return change('POST', `/${collection}`, body, `Created ${body.name || ''}`);
  const changed = Object.fromEntries(Object.entries(body)
    .filter(([k, v]) => stable(v) !== stable(original[k])));
  if (!Object.keys(changed).length) return true;
  return change('PUT', `/${collection}/${id}`, changed, 'Saved');
}

const field = (label, input) => ({ input, el: h('label.field', {}, label, input) });
const textField = (label, value = '', props = {}) =>
  field(label, h('input', { type: 'text', value: value ?? '', required: true, maxLength: 32, autocomplete: 'off', ...props }));
const numberField = (label, value, props = {}) =>
  field(label, h('input', { type: 'number', step: 'any', ...props, value: value ?? '' }));
// Options are strings or [value, label] pairs.
const selectField = (label, options, value) => {
  const input = h('select', {}, options.map(o => Array.isArray(o) ? h('option', { value: o[0] }, o[1]) : h('option', { value: o }, o)));
  if (value !== undefined) input.value = value;
  return field(label, input);
};
const checkField = (label, checked) => {
  const input = h('input', { type: 'checkbox', checked: !!checked });
  return { input, el: h('label.check', {}, input, label) };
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

// ---------- page parts ----------

const bar = (text, ...buttons) => h('div.bar', {}, h('p.muted', {}, text), h('div.actions', {}, buttons));
const section = (title, buttons, ...content) => h('section.section', {},
  h('div.bar', {}, h('h2', {}, title), h('div.actions', {}, buttons)), ...content);
const rows = (items, empty) => items.length ? h('ul.rows', {}, items) : h('p.muted', {}, empty);
const row = (title, detail, ...actions) => h('li', {},
  h('div', {}, title, detail && h('p.muted', {}, detail)), h('div.actions', {}, actions));
const enableSwitch = (id, name, on, path, body) => h('input', {
  type: 'checkbox', role: 'switch', id, checked: on, 'aria-label': `${name} enabled`,
  onchange: event => change('PUT', path, body(event.target.checked)),
});
