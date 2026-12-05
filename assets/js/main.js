(function () {
  'use strict';

  // ---- mobile nav ----
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // ---- code blocks: language label + copy button ----
  document.querySelectorAll('.prose div.highlighter-rouge').forEach(function (block) {
    var m = block.className.match(/language-([\w+-]+)/);
    if (m && m[1] !== 'plaintext' && m[1] !== 'text') {
      var label = document.createElement('span');
      label.className = 'code-lang';
      label.textContent = m[1];
      block.appendChild(label);
    }

    var code = block.querySelector('pre');
    if (!code || !navigator.clipboard) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy-btn';
    btn.textContent = 'copy';
    btn.setAttribute('aria-label', 'Copy code to clipboard');
    btn.addEventListener('click', function () {
      navigator.clipboard.writeText(code.innerText.replace(/\n$/, '')).then(function () {
        btn.textContent = 'copied!';
        btn.classList.add('copied');
        setTimeout(function () {
          btn.textContent = 'copy';
          btn.classList.remove('copied');
        }, 1500);
      });
    });
    block.appendChild(btn);
  });

  // ---- posts page: section tabs + tag filter (deep-linkable via #section or #tag) ----
  var tabs = document.querySelectorAll('.section-tab');
  var tagBtns = document.querySelectorAll('.tag-btn');
  if (tabs.length || tagBtns.length) {
    var state = { section: 'all', tag: 'all' };
    var has = function (list, attr, val) {
      return Array.prototype.some.call(list, function (b) { return b.getAttribute(attr) === val; });
    };

    var render = function () {
      tabs.forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-section') === state.section); });
      tagBtns.forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-filter') === state.tag); });
      document.querySelectorAll('.post-row').forEach(function (row) {
        var tags = (row.getAttribute('data-tags') || '').split(' ');
        var okSec = state.section === 'all' || row.getAttribute('data-section') === state.section;
        var okTag = state.tag === 'all' || tags.indexOf(state.tag) !== -1;
        row.classList.toggle('hidden', !(okSec && okTag));
      });
      document.querySelectorAll('.section-group').forEach(function (g) {
        g.classList.toggle('hidden', !g.querySelector('.post-row:not(.hidden)'));
      });
    };

    var setHash = function (val) {
      history.replaceState(null, '', val === 'all' ? location.pathname : '#' + val);
    };

    tabs.forEach(function (b) {
      b.addEventListener('click', function () {
        state.section = b.getAttribute('data-section');
        state.tag = 'all';
        setHash(state.section);
        render();
      });
    });
    tagBtns.forEach(function (b) {
      b.addEventListener('click', function () {
        state.tag = b.getAttribute('data-filter');
        setHash(state.tag !== 'all' ? state.tag : state.section);
        render();
      });
    });

    var fromHash = function () {
      var h = decodeURIComponent(location.hash.slice(1));
      state = { section: 'all', tag: 'all' };
      if (h && has(tabs, 'data-section', h)) state.section = h;
      else if (h && has(tagBtns, 'data-filter', h)) state.tag = h;
      render();
    };
    window.addEventListener('hashchange', fromHash);
    fromHash();
  }
})();
