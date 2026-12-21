'use strict';
// The Bridge page: settings, registered apps, software and capacity.

let capabilities = null;

const facts = pairs => h('dl.facts', {}, pairs.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v === undefined || v === null || v === '' ? 'Unknown' : String(v))]));

async function editTimezone() {
  let zones;
  try {
    zones = await api('GET', '/info/timezones');
  } catch (err) {
    toast(err.message);
    return;
  }
  const zone = selectField('Time zone', zones, state.config.timezone);
  openDialog({
    title: 'Time zone', fields: [zone.el, h('p.muted', {}, 'Schedules run in this time zone.')],
    save: () => change('PUT', '/config', { timezone: zone.input.value }, 'Saved'),
  });
}

function pressLinkButton() {
  openDialog({
    title: 'Press the link button?', action: 'Press',
    fields: [h('p', {}, 'For about 30 seconds, any app on your network can register itself with the bridge. This does the same as the button on the bridge. If the bridge refuses, press the real one.')],
    save: () => change('PUT', '/config', { linkbutton: true }, 'Link button pressed'),
  });
}

function registerApp() {
  const name = textField('App name', '', { maxLength: 40, placeholder: 'my-app#kitchen-tablet' });
  openDialog({
    title: 'Register an app', action: 'Create key',
    fields: [h('p', {}, 'Creates a key that another app can use to control the bridge. Press the link button first, then create the key within 30 seconds.'), name.el],
    save: async () => {
      const { key } = await api('POST', '/apps', { devicetype: name.input.value.trim() });
      await refresh();
      openDialog({
        title: 'New app key', action: 'Done',
        fields: [h('p', {}, 'Copy this key now. It will not be shown again.'), h('p.key', {}, key)],
        save: () => true,
      });
      return false; // keep the dialog open to show the key
    },
  });
}

function installUpdate() {
  openDialog({
    title: 'Install the software update?', action: 'Install', danger: true,
    fields: [h('p', {}, 'The bridge restarts and the lights cannot be controlled for a few minutes. An update cannot be undone, and could change or remove features this controller uses. Do not unplug the bridge while it installs.')],
    save: () => change('PUT', '/config', { swupdate: { updatestate: 3 } }, 'Installing the update'),
  });
}

// capacity lists how many more of each thing the bridge can store.
function capacity(obj, prefix = '') {
  return Object.entries(obj).flatMap(([k, v]) => {
    if (!v || typeof v !== 'object' || k === 'timezones') return [];
    const name = prefix ? `${prefix}, ${k}` : k[0].toUpperCase() + k.slice(1);
    const own = 'available' in v ? [[name, `${v.available} free${v.total === undefined ? '' : ` of ${v.total}`}`]] : [];
    return own.concat(capacity(v, name));
  });
}

async function loadCapabilities() {
  try {
    capabilities = await api('GET', '/capabilities');
    render();
  } catch (err) {
    toast(err.message);
  }
}

function bridgePage() {
  const c = state.config;
  const update = c.swupdate || {};
  const updateText = { 0: 'No update available', 1: 'Downloading an update', 2: 'An update is ready to install', 3: 'Installing an update' }[update.updatestate] || 'Unknown';
  const when = t => t ? t.replace('T', ' ') : 'unknown';
  return [
    section('Settings', [
      button('Rename', () => rename('/config', c.name), 'b-name'),
      button('Change time zone', editTimezone, 'b-zone')],
    facts([['Name', c.name], ['Time zone', c.timezone], ['Time on the bridge', when(c.localtime)], ['Model', c.modelid], ['API version', c.apiversion]])),
    section('Registered apps', [
      button('Press link button', pressLinkButton, 'b-link'),
      button('Register an app', registerApp, 'b-register')],
    rows([...state.apps].sort((a, b) => String(b.lastUsed).localeCompare(String(a.lastUsed))).map(a =>
      row(a.name, `Added ${when(a.created)} · last used ${when(a.lastUsed)}`, a.current
        ? h('span.muted', {}, 'This controller')
        : button('Remove', () => remove(`/apps/${a.id}`, a.name, 'The app can no longer control the bridge. Scenes and other items it created may be removed too.'), `a${a.id}-del`, 'danger'))),
    'No apps are registered.')),
    section('Software', [
      button('Check for updates', () => change('PUT', '/config', { swupdate: { checkforupdate: true } }, 'The bridge is checking'), 'b-check'),
      update.updatestate === 2 && button('Install update', installUpdate, 'b-install', 'danger')].filter(Boolean),
    facts([['Version', c.swversion], ['Update', updateText]])),
    section('Free space', capabilities ? [] : button('Show', loadCapabilities, 'b-capacity'),
      capabilities ? facts(capacity(capabilities)) : h('p.muted', {}, 'How many more lights, scenes and other items the bridge can store.')),
    section('Network', [],
      facts([['IP address', c.ipaddress], ['Network mask', c.netmask], ['Gateway', c.gateway], ['DHCP', c.dhcp ? 'On' : 'Off'], ['MAC address', c.mac], ['Zigbee channel', c.zigbeechannel]]),
      h('p.muted', {}, 'View only, because a mistake here could cut the bridge off from your network.')),
  ];
}
