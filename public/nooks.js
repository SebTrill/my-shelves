/* ============================================================================
   nooks.js — book nooks standing on the shelf.

   The shelf is not touched. Every spine is the same DOM element bookcase.js
   has always produced, drawn in CSS, selectable, themeable and tab-focusable.
   What this file adds is one transparent WebGL canvas lying over the page and
   a rule for lining the two up.

   THE RULE IS THE CAMERA. A perspective camera placed at

       z = (viewportHeight / 2) / tan(fov / 2)

   makes one world unit equal exactly one CSS pixel at z = 0. So a model
   spawned at a slot's own getBoundingClientRect() sits in that slot to the
   pixel, scrolls with it, and reflows with it.

   A CAMERA PER NOOK. One shared camera for the whole page means a nook off to
   the side is genuinely seen from the side — you get its right wall, and it
   reads as leaning although it is standing perfectly square. That is correct
   perspective and it looks wrong, because the shelf around it is flat. So the
   canvas is drawn one nook at a time, into a scissor rectangle around that
   nook, with the camera moved to sit dead in front of it. Every nook is seen
   square-on wherever it is, and the depth only appears when one is touched.

   FLAT UNTIL TOUCHED. At rest a nook is pushed back so its facade sits in the
   plane of the page and the whole depth of the diorama lies behind the shelf.
   Hovering brings it forward, turns it toward the pointer, and lights it.

   TWO FILES PER NOOK. The shelf loads a ~1 MB bake. Opening one streams the
   master — sixty-odd megabytes — which is the only view where the difference
   is visible. Both come out of R2 through our own origin; see server.js.
   ========================================================================= */
(function () {
  'use strict';

  var NK = window.NookGL;          // three.js + GLTFLoader + meshopt decoder

  /* What each theme does to the light in the room. A nook is lit by the room
     it is standing in, so switching theme re-lights it rather than tinting. */
  var LIGHTING = {
    original:     { key: 0xfff1d8, fill: 0x9fb8c8, amb: 0xf4e8cf, exp: 1.06, ambI: 0.62 },
    dark:         { key: 0xc8d2dc, fill: 0x4c5a6e, amb: 0x2a3038, exp: 0.90, ambI: 0.40 },
    'light-blue': { key: 0xf2f8ff, fill: 0xa9c6e6, amb: 0xdfeaf6, exp: 1.10, ambI: 0.66 },
    sage:         { key: 0xf6f3e2, fill: 0xa6bfa2, amb: 0xdfe6d6, exp: 1.06, ambI: 0.62 },
    pink:         { key: 0xfff0f0, fill: 0xe0b6c2, amb: 0xf6e2e6, exp: 1.08, ambI: 0.64 },
    lavender:     { key: 0xf4f0ff, fill: 0xb8aad8, amb: 0xe6e0f4, exp: 1.06, ambI: 0.62 }
  };

  var FOV     = 20;    // a longish lens: less spread across the neighbours
  var HEIGHT  = 244;   // a nook stands the full height of the shelf opening
  var LIFT    = 42;    // how far a hovered nook comes forward, in px
  var TURN    = 0.26;  // how far it turns toward the pointer, in radians
  var PAD     = 96;    // slack around a nook's scissor box for that overhang
  var REST_ENV = 0.55, HOVER_ENV = 1.30;

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var renderer, scene, camera, keyLight, fillLight, ambLight, glowLight, env, loader;
  var canvas, slots = [], cache = {}, inflight = {};
  var dirty = true, running = false, booted = false;
  var pointer = { x: -1e4, y: -1e4 };

  /* ------------------------------------------------------------- the stage */

  function boot() {
    if (booted) return !!renderer;
    booted = true;
    if (!NK || !window.WebGLRenderingContext) return false;
    try {
      canvas = document.createElement('canvas');
      canvas.className = 'nook-canvas';
      document.body.appendChild(canvas);
      renderer = new NK.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    } catch (err) {
      /* No WebGL — a nook simply does not appear, and the shelf is unchanged.
         The slot div stays, so nothing about the layout jumps. */
      if (canvas) canvas.remove();
      renderer = null;
      return false;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = NK.SRGBColorSpace;
    renderer.toneMapping = NK.ACESFilmicToneMapping;
    renderer.autoClear = false;

    scene = new NK.Scene();
    /* An indoor environment map is the difference between "a shape with a
       texture on it" and an object standing in a room. */
    scene.environment = new NK.PMREMGenerator(renderer)
      .fromScene(new NK.RoomEnvironment(), 0.04).texture;

    ambLight  = new NK.HemisphereLight(0xffffff, 0x554433, 0.62); scene.add(ambLight);
    keyLight  = new NK.DirectionalLight(0xffffff, 2.1); keyLight.position.set(-0.4, 0.8, 1); scene.add(keyLight);
    fillLight = new NK.DirectionalLight(0xffffff, 0.8); fillLight.position.set(0.7, 0.1, 0.6); scene.add(fillLight);
    /* One bulb, which moves to whichever nook the pointer is in. Eight lights
       would cost eight lights and only one can ever be lit. */
    glowLight = new NK.PointLight(0xffd79a, 0, 900, 1.6); scene.add(glowLight);

    camera = new NK.PerspectiveCamera(FOV, 1, 5, 20000);

    loader = new NK.GLTFLoader();
    loader.setMeshoptDecoder(NK.MeshoptDecoder);

    renderer.setSize(window.innerWidth, window.innerHeight, false);
    window.addEventListener('resize', function () {
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      mark();
    });
    window.addEventListener('scroll', mark, { passive: true });
    window.addEventListener('pointermove', function (e) {
      pointer.x = e.clientX; pointer.y = e.clientY;
      for (var i = 0; i < slots.length; i++) if (slots[i].hovered) { mark(); return; }
    }, { passive: true });

    applyTheme(document.documentElement.dataset.theme || 'original');
    return true;
  }

  function applyTheme(id) {
    if (!renderer) return;
    var L = LIGHTING[id] || LIGHTING.original;
    keyLight.color.setHex(L.key);
    fillLight.color.setHex(L.fill);
    ambLight.color.setHex(L.amb);
    ambLight.intensity = L.ambI;
    renderer.toneMappingExposure = L.exp;
    mark();
  }

  function mark() {
    if (!renderer) return;
    dirty = true;
    if (!running) { running = true; requestAnimationFrame(frame); }
  }

  /* The shelf moves things with CSS transitions — a book swinging open pushes
     its neighbours aside over half a second, and the row itself may slide to
     make room. None of that raises an event this layer can follow, and a model
     is pinned to its slot's bounding rectangle, so that rectangle has to be
     re-read every frame for the duration or the nook jumps to its new place
     instead of travelling there. bookcase.js calls this on every open and
     close. */
  var pumpUntil = 0;
  function pump(ms) {
    pumpUntil = Math.max(pumpUntil, Date.now() + (ms || 760));
    mark();
  }

  /* ------------------------------------------------------------ the models */

  function url(slug, which) {
    return '/api/nooks/' + encodeURIComponent(slug) + '/' + which + '.glb';
  }

  /* Normalised on load: centred in x and z, standing on y = 0, one unit tall,
     so a slot only has to say how tall it is. */
  function normalise(gltf) {
    var o = gltf.scene;
    var box = new NK.Box3().setFromObject(o);
    var size = new NK.Vector3(); box.getSize(size);
    var ctr = new NK.Vector3(); box.getCenter(ctr);
    o.position.set(-ctr.x, -box.min.y, -ctr.z);
    var wrap = new NK.Group();
    wrap.add(o);
    wrap.scale.setScalar(1 / size.y);
    wrap.userData.aspect = size.x / size.y;
    wrap.userData.depth = size.z / size.y;
    return wrap;
  }

  function load(slug, which, onProgress) {
    var id = slug + ':' + which;
    if (cache[id]) return Promise.resolve(cache[id]);
    if (inflight[id]) return inflight[id];
    inflight[id] = new Promise(function (res, rej) {
      loader.load(url(slug, which), function (gltf) {
        cache[id] = normalise(gltf);
        delete inflight[id];
        res(cache[id]);
      }, onProgress, function (err) { delete inflight[id]; rej(err); });
    });
    return inflight[id];
  }

  /* --------------------------------------------------------------- a slot */

  function slotWidth(aspect) { return Math.round(HEIGHT * aspect); }

  /* Called by bookcase.js through options.buildNook. Everything the shelf
     needs to know about a nook is the --w on this element. */
  function buildSlot(placement, handlers) {
    var el = document.createElement('div');
    el.className = 'nook-slot';
    el.dataset.placement = placement.id;
    el.dataset.slug = placement.slug;
    el.style.setProperty('--w', slotWidth(placement.aspect) + 'px');
    el.style.setProperty('--h', HEIGHT + 'px');
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', placement.name + ' — book nook. Enter to open.');
    el.innerHTML =
      '<span class="nook-plate"></span>' +
      (handlers && handlers.editable
        ? '<button class="nook-x" type="button" title="Take this nook off the shelf">✕</button>'
        : '');
    el.querySelector('.nook-plate').textContent = placement.name;

    var rec = { el: el, placement: placement, group: null, mats: [], t: 0, hovered: false };
    slots.push(rec);

    if (boot()) {
      load(placement.slug, 'model').then(function (proto) {
        var obj = proto.clone(true);
        /* clone(true) shares materials, and a nook has to be able to light up
           without its twin two shelves down lighting up too. */
        obj.traverse(function (n) {
          if (!n.isMesh || !n.material) return;
          n.material = n.material.clone();
          n.material.envMapIntensity = REST_ENV;
          rec.mats.push(n.material);
        });
        var g = new NK.Group();
        g.add(obj);
        rec.group = g;
        scene.add(g);
        el.classList.add('is-loaded');
        mark();
      }).catch(function () { el.classList.add('is-missing'); });
    }

    el.addEventListener('pointerenter', function () { rec.hovered = true; mark(); });
    el.addEventListener('pointerleave', function () { rec.hovered = false; mark(); });
    el.addEventListener('focus', function () { rec.hovered = true; mark(); });
    el.addEventListener('blur', function () { rec.hovered = false; mark(); });
    el.addEventListener('click', function (e) {
      if (e.target.closest('.nook-x')) return;
      openNook(placement);
    });
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNook(placement); }
    });
    var x = el.querySelector('.nook-x');
    if (x && handlers && handlers.onRemove) {
      x.addEventListener('click', function (e) {
        e.stopPropagation();
        handlers.onRemove(placement);
      });
    }
    return el;
  }

  /* A redraw of the case throws every slot element away, so the records that
     pointed at them have to go too, or the scene fills up with orphans. */
  function clearSlots() {
    slots.forEach(function (s) { if (s.group && scene) scene.remove(s.group); });
    slots = [];
    mark();
  }

  /* --------------------------------------------------------------- a frame */

  function clamp(v) { return Math.max(-1, Math.min(1, v)); }

  function frame() {
    var moving = false;
    var W = window.innerWidth, H = window.innerHeight;
    var half = Math.tan((FOV * Math.PI / 180) / 2);
    var draw = [], lit = null;

    for (var i = 0; i < slots.length; i++) {
      var s = slots[i];
      if (!s.group) { moving = true; continue; }
      var r = s.el.getBoundingClientRect();
      s.group.visible = false;
      if (r.width === 0 || r.bottom < -300 || r.top > H + 300) continue;

      var goal = s.hovered ? 1 : 0;
      if (reduced) s.t = goal;
      else if (Math.abs(s.t - goal) > 0.002) { s.t += (goal - s.t) * 0.16; moving = true; }
      else s.t = goal;

      var obj = s.group.children[0];
      var scale = Math.min(r.height, r.width / obj.userData.aspect);
      s.group.scale.setScalar(scale);
      s.group.position.set(
        r.left + r.width / 2 - W / 2,
        H / 2 - r.bottom,
        -obj.userData.depth * scale * 0.5 + LIFT * s.t
      );

      var px = 0, py = 0;
      if (s.t > 0.001) {
        px = clamp((pointer.x - (r.left + r.width / 2)) / (r.width / 2 + 60));
        py = clamp((pointer.y - (r.top + r.height / 2)) / (r.height / 2 + 60));
      }
      s.group.rotation.y = -px * TURN * s.t;
      s.group.rotation.x = py * TURN * 0.45 * s.t;

      var ei = REST_ENV + (HOVER_ENV - REST_ENV) * s.t;
      for (var m = 0; m < s.mats.length; m++) s.mats[m].envMapIntensity = ei;
      s.el.classList.toggle('is-lifted', s.t > 0.5);

      if (s.t > 0.05 && (!lit || s.t > lit.t)) lit = s;
      draw.push({ s: s, r: r });
    }

    if (lit) {
      var lr = lit.el.getBoundingClientRect();
      glowLight.color.set(lit.placement.glow || '#ffd79a');
      glowLight.position.set(lr.left + lr.width / 2 - W / 2,
                             H / 2 - (lr.bottom - lr.height * 0.45),
                             -lit.group.scale.x * 0.30);
      glowLight.distance = Math.max(200, lit.group.scale.x * 2.2);
      var want = 2.9 * lit.t;
      glowLight.intensity += (want - glowLight.intensity) * 0.2;
      if (Math.abs(want - glowLight.intensity) > 0.01) moving = true;
    } else if (glowLight.intensity > 0.01) { glowLight.intensity *= 0.82; moving = true; }
    else glowLight.intensity = 0;

    if (dirty || moving) {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      renderer.clear(true, true, true);
      renderer.setScissorTest(true);
      for (var d = 0; d < draw.length; d++) {
        var rr = draw[d].r;
        var vx = rr.left - PAD, vy = rr.top - PAD;
        var vw = rr.width + PAD * 2, vh = rr.height + PAD * 2;
        camera.aspect = vw / vh;
        camera.position.set(vx + vw / 2 - W / 2, H / 2 - (vy + vh / 2), (vh / 2) / half);
        camera.rotation.set(0, 0, 0);
        camera.updateProjectionMatrix();
        renderer.setViewport(vx, H - vy - vh, vw, vh);
        renderer.setScissor(vx, H - vy - vh, vw, vh);
        draw[d].s.group.visible = true;
        renderer.render(scene, camera);
        draw[d].s.group.visible = false;
      }
      renderer.setScissorTest(false);
      dirty = false;
    }

    if (viewer.open) { moving = true; drawViewer(); }
    if (Date.now() < pumpUntil) { dirty = true; moving = true; }

    if (moving || slots.some(function (x) { return !x.group; })) requestAnimationFrame(frame);
    else running = false;
  }

  /* -------------------------------------------------- opening one full size */

  /* This is where the masters earn their keep. A nook on a shelf is 150 px
     wide and a 1 MB bake is indistinguishable from the 62 MB original there.
     Opened, it fills the screen — and then you can read the sign over the
     door, so the original is fetched, once, with a progress bar. */
  var viewer = { open: false, el: null, canvas: null, scene: null, cam: null,
                 group: null, angle: 0, drag: null, abort: null };

  function openNook(placement) {
    if (!boot()) return;
    if (viewer.open) return;
    viewer.open = true;
    viewer.angle = 0;

    var el = document.createElement('div');
    el.className = 'nook-viewer';
    el.innerHTML =
      '<div class="nook-viewer-scrim"></div>' +
      '<div class="nook-viewer-stage">' +
        '<canvas></canvas>' +
        '<div class="nook-viewer-bar"><i></i></div>' +
        '<div class="nook-viewer-note"></div>' +
      '</div>' +
      '<div class="nook-viewer-head">' +
        '<b></b><span></span>' +
        '<button class="nook-viewer-close" type="button" aria-label="Close">✕</button>' +
      '</div>';
    el.querySelector('.nook-viewer-head b').textContent = placement.name;
    document.body.appendChild(el);
    document.body.classList.add('nook-viewing');
    viewer.el = el;

    var note = el.querySelector('.nook-viewer-note');
    var bar = el.querySelector('.nook-viewer-bar');
    var fill = bar.querySelector('i');
    var sub = el.querySelector('.nook-viewer-head span');

    function close() {
      document.body.classList.remove('nook-viewing');
      if (viewer.abort) viewer.abort();
      el.remove();
      viewer.open = false; viewer.el = null; viewer.group = null; viewer.scene = null;
      mark();
    }
    el.querySelector('.nook-viewer-close').addEventListener('click', close);
    el.querySelector('.nook-viewer-scrim').addEventListener('click', close);
    document.addEventListener('keydown', function esc(e) {
      if (e.key === 'Escape' && viewer.open) { close(); document.removeEventListener('keydown', esc); }
      else if (!viewer.open) document.removeEventListener('keydown', esc);
    });

    viewer.canvas = el.querySelector('canvas');
    viewer.scene = new NK.Scene();
    viewer.scene.environment = scene.environment;
    viewer.scene.add(new NK.HemisphereLight(0xffffff, 0x554433, 0.66));
    var k = new NK.DirectionalLight(0xfff1d8, 2.2); k.position.set(-0.4, 0.8, 1); viewer.scene.add(k);
    var f = new NK.DirectionalLight(0x9fb8c8, 0.8); f.position.set(0.8, 0.15, 0.6); viewer.scene.add(f);
    var lamp = new NK.PointLight(placement.glow || '#ffd79a', 3.2, 12, 1.6);
    lamp.position.set(0, 0.1, -0.2); viewer.scene.add(lamp);
    viewer.cam = new NK.PerspectiveCamera(26, 1, 0.01, 60);
    viewer.cam.position.set(0, 0, 2.5);

    /* The shelf version goes up immediately so there is something to look at
       while the master comes down. */
    load(placement.slug, 'model').then(function (proto) {
      if (!viewer.open || viewer.group) return;
      show(proto, 'shelf copy');
    });

    var total = Number(placement.master_bytes) || 0;
    var cancelled = false;
    viewer.abort = function () { cancelled = true; };
    note.textContent = 'Fetching the full-detail model…';
    bar.classList.add('on');

    load(placement.slug, 'master', function (e) {
      if (!e) return;
      var got = e.loaded || 0;
      var all = e.total || total;
      fill.style.width = all ? Math.min(100, (got / all) * 100) + '%' : '0%';
      note.textContent = all
        ? 'Full detail — ' + (got / 1048576).toFixed(1) + ' of ' + (all / 1048576).toFixed(0) + ' MB'
        : 'Full detail — ' + (got / 1048576).toFixed(1) + ' MB';
    }).then(function (proto) {
      if (cancelled || !viewer.open) return;
      show(proto, 'full detail');
      bar.classList.remove('on');
      note.textContent = '';
    }).catch(function () {
      if (cancelled || !viewer.open) return;
      bar.classList.remove('on');
      note.textContent = 'The full-detail model could not be fetched — showing the shelf copy.';
    });

    function show(proto, label) {
      if (viewer.group) viewer.scene.remove(viewer.group);
      var g = new NK.Group();
      var o = proto.clone(true);
      o.position.y = -0.5;
      g.add(o);
      viewer.scene.add(g);
      viewer.group = g;
      sub.textContent = label;
    }

    /* Drag to turn it. This is the one place a nook can be looked at from
       any side, so it is the one place that is worth the handle. */
    var stage = el.querySelector('.nook-viewer-stage');
    stage.addEventListener('pointerdown', function (e) {
      viewer.drag = { x: e.clientX, a: viewer.angle };
      stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', function (e) {
      if (!viewer.drag) return;
      viewer.angle = viewer.drag.a + (e.clientX - viewer.drag.x) * 0.006;
    });
    stage.addEventListener('pointerup', function () { viewer.drag = null; });
    stage.addEventListener('pointercancel', function () { viewer.drag = null; });

    mark();
  }

  function drawViewer() {
    if (!viewer.open || !viewer.canvas) return;
    var stage = viewer.el.querySelector('.nook-viewer-stage');
    var w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    if (viewer.canvas.width !== Math.round(w * dpr)) {
      viewer.canvas.width = Math.round(w * dpr);
      viewer.canvas.height = Math.round(h * dpr);
    }
    if (!viewer.group) return;
    if (!viewer.drag && !reduced) viewer.angle += 0.0016;
    viewer.group.rotation.y = viewer.angle;
    viewer.cam.aspect = w / h;
    viewer.cam.updateProjectionMatrix();

    /* Rendered on the one renderer the page already has, into an offscreen
       viewport, then blitted — a second WebGL context for one panel would
       cost a second copy of every texture. */
    var prev = new NK.Vector2(); renderer.getSize(prev);
    renderer.setScissorTest(false);
    renderer.setSize(w, h, false);
    renderer.setViewport(0, 0, w, h);
    renderer.clear(true, true, true);
    renderer.render(viewer.scene, viewer.cam);
    var ctx = viewer.canvas.getContext('2d');
    ctx.clearRect(0, 0, viewer.canvas.width, viewer.canvas.height);
    ctx.drawImage(renderer.domElement, 0, 0, viewer.canvas.width, viewer.canvas.height);
    renderer.setSize(prev.x, prev.y, false);
    dirty = true;
  }

  window.Nooks = {
    buildSlot: buildSlot,
    clearSlots: clearSlots,
    applyTheme: applyTheme,
    slotWidth: slotWidth,
    height: HEIGHT,
    mark: mark,
    pump: pump,
    open: openNook,
    count: function () { return slots.length; }
  };

  /* The theme picker already calls this hook when the room changes. */
  var prevHook = window.__onThemeChange;
  window.__onThemeChange = function (id) {
    if (typeof prevHook === 'function') prevHook(id);
    applyTheme(id);
  };
})();
