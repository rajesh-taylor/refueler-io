/* article-tables.js — Suite-Build-3 (24 Dec 2026)
   Opens and closes the pop-ups in the Editorial articles. Style: /assets/css/article-tables.css.
   A button with data-pop="<id>" opens <dialog class="pop" id="<id>">. The browser announces it as a
   dialog and puts the page behind out of reach; this file adds: focus goes to Close, Tab goes round
   inside, Esc / Close / a press outside shut it, and focus goes back to the button that opened it. */
(function () {
  'use strict';
  var still = window.matchMedia('(prefers-reduced-motion: reduce)');
  var opener = null;
  var pressedOutside = false;

  // Which was used last, the keyboard or a press: the focus ring is drawn only for the keyboard.
  var root = document.documentElement;
  document.addEventListener('keydown', function () { root.classList.add('by-keys'); }, true);
  document.addEventListener('pointerdown', function () { root.classList.remove('by-keys'); }, true);

  function open(button) {
    var pop = document.getElementById(button.getAttribute('data-pop'));
    if (!pop || pop.open) return;
    opener = button;
    pop.showModal();
    document.body.style.overflow = 'hidden';
    // A part that scrolls must be reachable from the keyboard.
    var body = pop.querySelector('.pop-body');
    if (body.scrollHeight > body.clientHeight) body.tabIndex = 0;
    else body.removeAttribute('tabindex');
    pop.querySelector('.pop-close').focus();
  }

  function shut(pop) {
    if (!pop.open || pop.classList.contains('is-closing')) return;
    pop.classList.add('is-closing');
    setTimeout(function () { pop.close(); }, still.matches ? 0 : 150);
  }

  document.addEventListener('click', function (e) {
    var button = e.target.closest('[data-pop]');
    if (button) return open(button);
    var close = e.target.closest('.pop-close');
    if (close) shut(close.closest('.pop'));
  });

  document.querySelectorAll('.pop').forEach(function (pop) {
    // Outside the panel is the dialog itself. The press must start there too: selecting text and
    // letting go outside doesn't shut it.
    pop.addEventListener('pointerdown', function (e) { pressedOutside = e.target === pop; });
    pop.addEventListener('click', function (e) { if (e.target === pop && pressedOutside) shut(pop); });

    pop.addEventListener('cancel', function (e) { e.preventDefault(); shut(pop); });   // Esc

    pop.addEventListener('close', function () {
      pop.classList.remove('is-closing');
      document.body.style.overflow = '';
      if (opener) opener.focus({ preventScroll: true });
      opener = null;
    });

    pop.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      // Every step is ours: Safari's own Tab passes over buttons, and would leave the pop-up.
      var stops = Array.prototype.slice.call(pop.querySelectorAll('button, a[href], [tabindex="0"]'));
      var next = stops.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1);
      e.preventDefault();
      stops[(next + stops.length) % stops.length].focus();
    });
  });
})();
