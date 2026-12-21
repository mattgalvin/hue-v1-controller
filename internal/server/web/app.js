'use strict';
// Navigation and polling. Loaded last.

const POLL_MS = 10000;

const pages = {
  rooms: roomsPage,
  lights: lightsPage,
  scenes: scenesPage,
  automation: automationPage,
  sensors: sensorsPage,
  bridge: bridgePage,
};

function render() {
  if (!state) return;
  const page = pages[location.hash.slice(1)] ? location.hash.slice(1) : 'rooms';
  const c = state.config;
  $('summary').textContent = `${c.name} · ${c.ipaddress} · software ${c.swversion} · API ${c.apiversion}`;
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
