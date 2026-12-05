try {
  // Return to the office already open in this tab using its room ID.
  const { room } = JSON.parse(sessionStorage.getItem('shift-last-report')) ?? {};
  if (typeof room === 'string' && /^[\w-]{24}$/.test(room)) {
    for (const link of document.querySelectorAll('[data-office-room]')) link.hash = `room=${room}`;
  }
} catch { /* The guide and its office links work with browser storage disabled. */ }

const links = document.querySelectorAll('.docs-index a');
const current = document.getElementById('docs-current');
const page = document.querySelector('.docs-page');
const intro = document.querySelector('.docs-intro');
const panels = document.querySelectorAll('.docs-body > section');
const shortcuts = document.querySelectorAll('[data-docs-links]');

function showCurrentSection() {
  const target = document.getElementById(location.hash.slice(1));
  const section = target?.closest('.docs-body > section') ?? panels[0];
  // Keep the link in the address bar so a panel can be bookmarked or reopened.
  for (const panel of panels) panel.hidden = panel !== section;
  intro.hidden = section.id !== 'general';
  for (const group of shortcuts) group.hidden = group.dataset.docsLinks !== section.id;
  for (const link of links) {
    if (link.hash === `#${section.id}`) {
      link.setAttribute('aria-current', 'location');
      current.textContent = link.textContent;
    } else {
      link.removeAttribute('aria-current');
    }
  }
  if (target !== section && target && section.contains(target)) {
    target.scrollIntoView({ block: 'start' });
  } else {
    page.scrollTop = 0;
    if (location.hash && getComputedStyle(page).overflowY === 'visible') page.scrollIntoView({ block: 'start' });
  }
}

window.addEventListener('hashchange', showCurrentSection);
showCurrentSection();
