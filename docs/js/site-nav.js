// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//  SHARED SITE NAV  — inject into any page via:
//    <div id="site-nav"></div>
//    <script src="/js/site-nav.js"></script>
//  Add future pages to the PAGES array below.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

(function () {
  const PAGES = [
    { href: '/',        label: 'Home',            match: p => p === '/' },
    { href: '/series/', label: 'Series Tracker',  match: p => p.startsWith('/series') },
    { href: '/moogle/', label: 'Moogle Tracker', match: p => p.startsWith('/moogle') },
    { href: '/artifacts/', label: 'Artifact Hub', match: p => p === '/artifacts/' || p === '/artifacts' || p === '/artifacts/index.html' },
  ];

  function injectNav() {
    const el = document.getElementById('site-nav');
    if (!el) return;
    const path = window.location.pathname;
    const items = PAGES.map(page => {
      const section = page.href.split('/')[1] || 'home';
      return page.match(path)
        ? `<span data-section="${section}" aria-current="page">${page.label}</span>`
        : `<a data-section="${section}" href="${page.href}">${page.label}</a>`;
    }).join('');
    el.innerHTML = `<nav aria-label="Main navigation" style="margin-top:12px;display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap;">${items}</nav>`;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectNav);
  } else {
    injectNav();
  }
})();
