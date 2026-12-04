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
