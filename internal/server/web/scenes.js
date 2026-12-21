'use strict';
// The Scenes page.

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

function recall(id, scene) {
  // Group 0 is every light; the bridge changes only the ones in the scene.
  return change('PUT', `/groups/${groupForScene(scene) || 0}/action`, { scene: id }, `${scene.name} applied`);
}

function editScene(id, scene) {
  const name = textField('Name', scene.name);
  const lights = lightPicker(scene.lights || []);
  openDialog({
    title: `Edit ${scene.name}`,
    fields: [name.el, lights.el, h('p.muted', {}, 'Use Light settings to choose what each light does in this scene.')],
    save: () => {
      const ids = lights.value();
      if (!ids.length) throw new Error('Choose at least one light.');
      const body = { name: name.input.value.trim() };
      if (!sameLights(ids, scene.lights || [])) body.lights = ids;
      return saveItem('scenes', id, scene, body);
    },
  });
}

// lightSettings edits what one light does in a scene.
function lightSettings(lightID, s) {
  const name = state.lights[lightID]?.name || `Light ${lightID}`;
  const original = 'ct' in s ? 'white' : 'xy' in s || 'hue' in s ? 'color' : 'none';
  const on = checkField('On', s.on);
  const range = (label, min, max, value, cls) => {
    const input = h(cls ? `input.tint.${cls}` : 'input', { type: 'range', min, max });
    input.value = value;
    return { input, el: h('label.field', {}, label, input) };
  };
  const bri = range('Brightness', 1, 254, s.bri ?? 254);
  const mode = selectField('Color', [['keep', original === 'none' ? 'Not set' : 'Keep the saved one'], ['white', 'White'], ['color', 'Color']], 'keep');
  const ct = range('White tone', 153, 500, s.ct ?? 366, 'ct');
  const hue = range('Hue', 0, 65535, s.hue ?? 0, 'hue');
  const sat = range('Saturation', 0, 254, s.sat ?? 254);
  const fadeTime = numberField('Fade (seconds)', s.transitiontime === undefined ? '' : s.transitiontime / 10, { min: 0, max: 6553, placeholder: 'Default' });
  const update = () => {
    bri.el.hidden = mode.el.hidden = !on.input.checked;
    ct.el.hidden = !on.input.checked || mode.input.value !== 'white';
    hue.el.hidden = sat.el.hidden = !on.input.checked || mode.input.value !== 'color';
  };
  on.input.onchange = mode.input.onchange = update;
  update();
  return {
    id: lightID,
    el: h('fieldset', {}, h('legend', {}, name), [on, bri, mode, ct, hue, sat, fadeTime].map(f => f.el)),
    // changes returns only what differs from the saved settings.
    changes: () => {
      const next = { on: on.input.checked };
      if (next.on) {
        if ('bri' in s || Number(bri.input.value) !== 254) next.bri = Number(bri.input.value);
        if (mode.input.value === 'white') next.ct = Number(ct.input.value);
        if (mode.input.value === 'color') Object.assign(next, { hue: Number(hue.input.value), sat: Number(sat.input.value) });
      }
      if (fadeTime.input.value !== '') next.transitiontime = Math.round(Number(fadeTime.input.value) * 10);
      return Object.fromEntries(Object.entries(next).filter(([k, v]) => s[k] !== v));
    },
  };
}

async function sceneLights(id, scene) {
  let full;
  try {
    full = await api('GET', `/scenes/${id}`);
  } catch (err) {
    toast(err.message);
    return;
  }
  const parts = Object.entries(full.lightstates || {}).map(([lightID, s]) => lightSettings(lightID, s));
  if (!parts.length) {
    toast('The bridge has no light settings for this scene. Set the lights, then use Overwrite.');
    return;
  }
  openDialog({
    title: `Light settings in ${scene.name}`, fields: parts.map(p => p.el),
    save: async () => {
      for (const part of parts) {
        const body = part.changes();
        if (Object.keys(body).length && !await change('PUT', `/scenes/${id}/lightstates/${part.id}`, body, 'Saved')) return false;
      }
      return true;
    },
  });
}

function sceneRow([id, s]) {
  return h('li', {},
    h('div', {}, s.name),
    h('div.actions', {},
      h('button', { id: `s-${id}-on`, onclick: () => recall(id, s) }, 'Apply'),
      h('button', { id: `s-${id}-edit`, onclick: () => editScene(id, s) }, 'Edit'),
      h('button', { id: `s-${id}-lights`, onclick: () => sceneLights(id, s) }, 'Light settings'),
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

const scenesPage = () => [
  bar(plural(Object.keys(state.scenes).length, 'scene'), h('button.primary', { id: 'new-scene', onclick: newScene }, 'New scene')),
  ...sceneSections()];
