// Sets the preview theme before the page draws: the device setting (light or dark), unless ?theme=light or ?theme=dark.
const html = document.documentElement;
const asked = (location.search.match(/[?&]theme=(light|dark)/) || [])[1];
const device = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
if (!html.getAttribute('data-color-mode')) html.setAttribute('data-color-mode', asked || device);
if (!asked && window.matchMedia) {
  // Follow the device if it switches while the page is open, until the person picks a mode with the toggle.
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => { if (!html.dataset.picked) html.setAttribute('data-color-mode', e.matches ? 'light' : 'dark'); });
}
