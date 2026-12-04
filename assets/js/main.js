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

  // ---- ASCII banner: scramble -> decode on load ----
  var art = document.querySelector('.ascii-banner');
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (art && !reduceMotion) {
    var target = art.textContent;
    var glyphs = '.:-=+*!?ixco#%@01';
    var order = [];   // random reveal threshold per char, biased top -> bottom
    var lines = target.split('\n').length;
    var row = 0;
    for (var i = 0; i < target.length; i++) {
      if (target[i] === '\n') { row++; order.push(-1); continue; }
      order.push(0.6 * Math.random() + 0.4 * (row / lines));
    }
    var duration = 1100;
    var start = null;
    var frame = function (ts) {
      if (start === null) start = ts;
      var t = Math.min((ts - start) / duration, 1);
      var out = '';
      for (var j = 0; j < target.length; j++) {
        var ch = target[j];
        if (ch === '\n' || ch === ' ' || order[j] <= t) out += ch;
        else out += glyphs[(Math.random() * glyphs.length) | 0];
      }
      art.textContent = out;
      if (t < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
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

  // ---- posts page: tag filter (deep-linkable via #tag) ----
  var buttons = document.querySelectorAll('.tag-btn');
  if (buttons.length) {
    var applyFilter = function (tag) {
      var found = false;
      buttons.forEach(function (b) {
        var match = b.getAttribute('data-filter') === tag;
        b.classList.toggle('active', match);
        if (match) found = true;
      });
      if (!found) {
        tag = 'all';
        buttons[0].classList.add('active');
      }
      document.querySelectorAll('.post-row').forEach(function (row) {
        var tags = (row.getAttribute('data-tags') || '').split(' ');
        row.classList.toggle('hidden', tag !== 'all' && tags.indexOf(tag) === -1);
      });
      document.querySelectorAll('.year-group').forEach(function (g) {
        g.classList.toggle('hidden', !g.querySelector('.post-row:not(.hidden)'));
      });
    };

    buttons.forEach(function (b) {
      b.addEventListener('click', function () {
        var tag = b.getAttribute('data-filter');
        history.replaceState(null, '', tag === 'all' ? location.pathname : '#' + tag);
        applyFilter(tag);
      });
    });

    applyFilter(decodeURIComponent(location.hash.slice(1)) || 'all');
  }
})();
