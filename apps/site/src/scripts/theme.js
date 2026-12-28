// The site's theme (OQ-152). The one script every page loads, from this origin, in the <head>
// before anything is painted, so a page never shows one theme and then the other. It is plain
// JavaScript served as written (not bundled), and it does three things:
//   1. reads the visitor's choice and sets `data-theme` on <html>: `dark`, `system` ("Match my
//      device"), or nothing for light, which is the default and what a page is without scripts;
//   2. marks <html> with `data-js`, which is what shows the switch (without scripts there is
//      nothing the switch could do, so it is not shown);
//   3. answers the switch: any element with `data-theme-choice`.
// The choice is kept in localStorage under `dp.theme` (`dark` or `system`; light keeps nothing),
// never in a cookie (SITE-07), and never leaves the browser.
/* global window, document, Element */
(function () {
  var KEY = 'dp.theme';
  var root = document.documentElement;

  function read() {
    try {
      var value = window.localStorage.getItem(KEY);
      return value === 'dark' || value === 'system' ? value : 'light';
    } catch {
      return 'light';
    }
  }

  function keep(choice) {
    try {
      if (choice === 'light') window.localStorage.removeItem(KEY);
      else window.localStorage.setItem(KEY, choice);
    } catch {
      // Storage is off: the choice holds for this page.
    }
  }

  function apply(choice) {
    if (choice === 'light') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', choice);
  }

  function mark(choice) {
    document.querySelectorAll('[data-theme-choice]').forEach(function (control) {
      control.setAttribute(
        'aria-pressed',
        String(control.getAttribute('data-theme-choice') === choice),
      );
    });
    // The browser's own bars follow the page (the colour comes from the stylesheet).
    var meta = document.querySelector('meta[name="theme-color"]');
    var page = window.getComputedStyle(root).getPropertyValue('--page').trim();
    if (meta && page) meta.setAttribute('content', page);
  }

  var choice = read();
  apply(choice);
  root.setAttribute('data-js', '');

  document.addEventListener('DOMContentLoaded', function () {
    mark(choice);
  });

  document.addEventListener('click', function (event) {
    var target = event.target instanceof Element ? event.target : null;
    var control = target ? target.closest('[data-theme-choice]') : null;
    var open = document.querySelector('details[data-theme-menu][open]');
    if (!control) {
      // A click anywhere else closes the header's small menu.
      if (open && !(target && open.contains(target))) open.removeAttribute('open');
      return;
    }
    var picked = control.getAttribute('data-theme-choice');
    choice = picked === 'dark' || picked === 'system' ? picked : 'light';
    keep(choice);
    apply(choice);
    mark(choice);
    if (open) open.removeAttribute('open');
  });

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    var open = document.querySelector('details[data-theme-menu][open]');
    if (!open) return;
    open.removeAttribute('open');
    var summary = open.querySelector('summary');
    if (summary) summary.focus();
  });

  // Another tab of the site changed it.
  window.addEventListener('storage', function (event) {
    if (event.key !== KEY && event.key !== null) return;
    choice = read();
    apply(choice);
    mark(choice);
  });
})();
