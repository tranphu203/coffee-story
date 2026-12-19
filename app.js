(() => {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const isScreenshot = params.get('screenshot') === '1';
  const paramP = params.has('p') ? Number(params.get('p')) : null;
  const hasFixedP = paramP !== null && Number.isFinite(paramP);
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = params.get('reducedMotion') === '1' || reducedMotionQuery.matches;
  const finePointer = window.matchMedia('(pointer: fine)').matches;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => (b === a ? 0 : clamp((v - a) / (b - a), 0, 1));
  const smoothstep = (a, b, v) => {
    const t = invLerp(a, b, v);
    return t * t * (3 - 2 * t);
  };

  // DOM References
  const loader = document.getElementById('stage-loader');
  const header = document.getElementById('corner-header');
  const brandTopLink = document.getElementById('brand-top-link');

  const scenes = {
    s1: document.getElementById('scene-1'),
    s2: document.getElementById('scene-2'),
    s3: document.getElementById('scene-3'),
    s4: document.getElementById('scene-4'),
  };

  const layers = {
    s1Scene: document.getElementById('s1-scene'),
    s1Mid: document.getElementById('s1-mid'),
    s1Near: document.getElementById('s1-near'),
    coverWrap: document.getElementById('cover-title-wrap'),
    coverTitle: document.getElementById('cover-title'),

    s2Scene: document.getElementById('s2-scene'),
    s2Mid: document.getElementById('s2-mid'),
    s2Near: document.getElementById('s2-near'),

    s3Scene: document.getElementById('s3-scene'),
    s3Mid: document.getElementById('s3-mid'),
    s3Near: document.getElementById('s3-near'),

    s4Scene: document.getElementById('s4-scene'),
    s4Mid: document.getElementById('s4-mid'),
    s4Near: document.getElementById('s4-near'),

    w1Pillar: document.getElementById('w1-pillar'),
    w2Left: document.getElementById('w2-door-left'),
    w2Right: document.getElementById('w2-door-right'),
    w3Beam: document.getElementById('w3-beam'),
  };

  const beats = {
    b1: document.getElementById('beat-1'),
    b2: document.getElementById('beat-2'),
    b3: document.getElementById('beat-3'),
    b4: document.getElementById('beat-4'),
  };

  // Timeline constants (4 scenes + 3 physical one-way transitions)
  // T1 (1->2 lateral pillar): 0.22 .. 0.30
  // T2 (2->3 parting doors):  0.50 .. 0.59 (door fully closed 0.541..0.549, swap at 0.545)
  // T3 (3->4 horizontal beam):0.76 .. 0.84
  const T1_START = 0.22;
  const T1_END = 0.30;
  const T2_START = 0.50;
  const T2_SWAP = 0.545;
  const T2_END = 0.59;
  const T3_START = 0.76;
  const T3_END = 0.84;

  // Pointer parallax state (subtle opposing drift on fine pointer only)
  let ptrTargetX = 0;
  let ptrTargetY = 0;
  let ptrX = 0;
  let ptrY = 0;

  // Scroll state
  let targetP = hasFixedP ? clamp(paramP, 0, 1) : 0;
  let currentP = targetP;

  function setLayerVisible(el, visible, willChange = 'transform') {
    if (visible) {
      if (el.style.visibility !== 'visible') {
        el.style.visibility = 'visible';
        el.style.willChange = willChange;
      }
    } else {
      if (el.style.visibility !== 'hidden') {
        el.style.visibility = 'hidden';
        el.style.willChange = 'auto';
        el.style.filter = 'none';
      }
    }
  }

  function setSceneVisible(el, visible) {
    if (visible) {
      if (el.style.visibility !== 'visible') {
        el.style.visibility = 'visible';
      }
    } else {
      if (el.style.visibility !== 'hidden') {
        el.style.visibility = 'hidden';
        el.style.clipPath = 'none';
      }
    }
  }

  function setTransform(el, txPct, tyPct, scale = 1) {
    el.style.transform = `translate3d(${txPct.toFixed(3)}%, ${tyPct.toFixed(3)}%, 0) scale(${scale.toFixed(4)})`;
  }

  function setBeat(el, opacity, yOffsetPx, isFinale = false) {
    const active = opacity > 0.01;
    el.classList.toggle('is-active', active);
    el.setAttribute('aria-hidden', active ? 'false' : 'true');
    if (isFinale) {
      el.classList.toggle('is-interactive', opacity > 0.65);
      el.style.transform = `translate3d(-50%, ${yOffsetPx.toFixed(1)}px, 0)`;
    } else {
      el.style.transform = `translate3d(0, ${yOffsetPx.toFixed(1)}px, 0)`;
    }
    el.style.opacity = opacity.toFixed(3);
  }

  function setBlur(el, px) {
    if (px < 0.15 || reducedMotion) {
      if (el.style.filter !== 'none') el.style.filter = 'none';
    } else {
      el.style.filter = `blur(${px.toFixed(2)}px)`;
    }
  }

  // Pure reversible render function of progress p in [0..1]
  function render(p) {
    const motionScale = reducedMotion ? 0.18 : 1;
    const px = reducedMotion ? 0 : ptrX;
    const py = reducedMotion ? 0 : ptrY;

    // Corner header: strictly hidden & inert at p = 0, revealed smoothly once scrolling begins
    const showHeader = p >= 0.04;
    header.classList.toggle('is-visible', showHeader);
    if (showHeader) {
      header.removeAttribute('inert');
    } else {
      header.setAttribute('inert', '');
    }

    // ------------------------------------------------------------------
    // SCENE VISIBILITY & STRICT WIPE BOUNDARIES (Zero pre-wipe flashes!)
    // ------------------------------------------------------------------
    const s1Active = p < T1_END;
    const s2Active = p >= T1_START && p < T2_SWAP;
    const s3Active = p >= T2_SWAP && p < T3_END;
    const s4Active = p >= T3_START;

    setSceneVisible(scenes.s1, s1Active);
    setSceneVisible(scenes.s2, s2Active);
    setSceneVisible(scenes.s3, s3Active);
    setSceneVisible(scenes.s4, s4Active);

    // ------------------------------------------------------------------
    // SCENE 1: Phố đèn lồng ban đêm (p = 0.00 .. 0.30)
    // ------------------------------------------------------------------
    if (s1Active) {
      const t1 = invLerp(0.0, T1_END, p);
      // z-scene slow pan within overscan
      setTransform(
        layers.s1Scene,
        lerp(0.5, -2.4, t1) * motionScale - px * 0.45,
        lerp(0.0, -0.9, t1) * motionScale - py * 0.32,
        lerp(1.06, 1.13, t1 * motionScale)
      );

      // Monumental Z-Sandwiched Cover Title (PHỐ HỘI) at p = 0
      const coverFade = 1 - smoothstep(0.012, 0.068, p);
      const coverDriftY = lerp(0, -14, invLerp(0, 0.07, p)) * motionScale;
      setLayerVisible(layers.coverWrap, coverFade > 0.005, 'transform, opacity');
      layers.coverWrap.style.opacity = coverFade.toFixed(3);
      layers.coverWrap.setAttribute('aria-hidden', coverFade > 0.05 ? 'false' : 'true');
      setTransform(layers.coverWrap, px * 0.35, coverDriftY + py * 0.25, lerp(1, 1.04, 1 - coverFade));

      // z-mid (carved terracotta gable & lantern): at p=0 overlaps lower edge of PHỐ HỘI for 2.5D depth,
      // then glides cleanly downward (+ty outward bottom tuck!) revealing the full glowing cobblestone street!
      const gableDrop = smoothstep(0.0, 0.125, p);
      const s1MidTy = lerp(1.5, 58, gableDrop);
      setLayerVisible(layers.s1Mid, s1MidTy < 56);
      setTransform(
        layers.s1Mid,
        lerp(0, -1.8, t1) * motionScale + px * 0.95,
        s1MidTy + py * 0.55,
        lerp(1.02, 1.07, gableDrop * motionScale)
      );

      // z-near (top-right silk lanterns & eave): anchored right & top -> outward tuck (+tx, -ty) only!
      setLayerVisible(layers.s1Near, true);
      setTransform(
        layers.s1Near,
        lerp(8.5, 28, t1) + px * 1.65,
        lerp(-6.5, -18, t1) + py * 1.15,
        lerp(1.02, 1.11, t1 * motionScale)
      );
      setBlur(layers.s1Near, lerp(0, 2.2, smoothstep(0.14, 0.27, p)));
    } else {
      setLayerVisible(layers.coverWrap, false);
      setLayerVisible(layers.s1Mid, false);
      setLayerVisible(layers.s1Near, false);
    }

    // ------------------------------------------------------------------
    // TRANSITION 1 -> 2: One-Way Lateral Timber Pillar Pass-Through
    // ------------------------------------------------------------------
    if (p >= T1_START && p <= T1_END) {
      const wt = invLerp(T1_START, T1_END, p);
      const pillarTx = lerp(86, -86, wt);
      setLayerVisible(layers.w1Pillar, true);
      setTransform(layers.w1Pillar, pillarTx, 0, 1.03);

      // Lock incoming scene-2 clip seam strictly at pillar center X (solid spine spans cx +/- 17%)
      const cx = 50 + pillarTx;
      const leftClip = clamp(cx, 0, 100);
      scenes.s2.style.clipPath = leftClip > 0.05 ? `inset(0 0 0 ${leftClip.toFixed(2)}%)` : 'none';
    } else {
      setLayerVisible(layers.w1Pillar, false);
      if (s2Active) scenes.s2.style.clipPath = 'none';
    }

    // ------------------------------------------------------------------
    // SCENE 2: Sông Hoài & Thuyền thả hoa đăng (p = 0.22 .. 0.545)
    // ------------------------------------------------------------------
    if (s2Active) {
      const t2 = invLerp(T1_START, T2_SWAP, p);
      setTransform(
        layers.s2Scene,
        lerp(1.8, -2.0, t2) * motionScale - px * 0.45,
        lerp(0.2, -0.7, t2) * motionScale - py * 0.3,
        lerp(1.06, 1.13, t2 * motionScale)
      );

      // z-mid (sampan boat bow anchored left & bottom -> clamp tx <= 0, ty >= 0 so seams stay offscreen!)
      setLayerVisible(layers.s2Mid, true);
      setTransform(
        layers.s2Mid,
        lerp(-13, -1.5, t2) + Math.min(0, px * 1.1 - 0.8),
        lerp(10, 1.5, t2) + Math.max(0, py * 0.65 + 0.5),
        lerp(1.02, 1.06, t2 * motionScale)
      );

      // z-near (overhanging jetty eave & willow leaves anchored right & top -> outward tuck +tx, -ty)
      setLayerVisible(layers.s2Near, true);
      setTransform(
        layers.s2Near,
        lerp(10.5, 25, t2) + px * 1.6,
        lerp(-9.5, -18, t2) + py * 1.1,
        lerp(1.02, 1.09, t2 * motionScale)
      );
      setBlur(layers.s2Near, lerp(0.5, 2.0, smoothstep(0.36, 0.50, p)));
    } else {
      setLayerVisible(layers.s2Mid, false);
      setLayerVisible(layers.s2Near, false);
    }

    // ------------------------------------------------------------------
    // TRANSITION 2 -> 3: Symmetrical Parting Hội An Carved Wood Doors
    // ------------------------------------------------------------------
    if (p >= T2_START && p <= T2_END) {
      const dt = invLerp(T2_START, T2_END, p);
      let openFrac = 0; // 0 = 100% closed airtight, 1 = completely offscreen
      if (dt < 0.44) {
        openFrac = 1 - smoothstep(0.0, 0.44, dt);
      } else if (dt <= 0.56) {
        openFrac = 0;
      } else {
        openFrac = smoothstep(0.56, 1.0, dt);
      }
      const doorShift = openFrac * 56;
      const doorScale = lerp(1.04, 1.0, openFrac);
      setLayerVisible(layers.w2Left, true);
      setLayerVisible(layers.w2Right, true);
      setTransform(layers.w2Left, -doorShift, 0, doorScale);
      setTransform(layers.w2Right, doorShift, 0, doorScale);
    } else {
      setLayerVisible(layers.w2Left, false);
      setLayerVisible(layers.w2Right, false);
    }

    // ------------------------------------------------------------------
    // SCENE 3: Quầy pha cà phê muối (p = 0.545 .. 0.84)
    // ------------------------------------------------------------------
    if (s3Active) {
      const t3 = invLerp(T2_SWAP, T3_END, p);
      setTransform(
        layers.s3Scene,
        lerp(-1.4, 1.6, t3) * motionScale - px * 0.45,
        lerp(0.6, -1.0, t3) * motionScale - py * 0.3,
        lerp(1.06, 1.14, t3 * motionScale)
      );

      // z-mid (bottom-right dark wood bar corner -> clamp tx >= 0, ty >= 0)
      setLayerVisible(layers.s3Mid, true);
      setTransform(
        layers.s3Mid,
        lerp(11, 2, t3) + Math.max(0, px * 0.95 + 0.8),
        lerp(12, 2.5, t3) + Math.max(0, py * 0.6 + 0.5),
        lerp(1.02, 1.06, t3 * motionScale)
      );

      // z-near (top-left woven bamboo pendant lamp -> clamp tx <= 0, ty <= 0)
      setLayerVisible(layers.s3Near, true);
      setTransform(
        layers.s3Near,
        lerp(0, -6.5, t3) + Math.min(0, px * 1.4 - 0.5),
        lerp(-1.0, -7.5, t3) + Math.min(0, py * 1.0 - 0.5),
        lerp(1.01, 1.07, t3 * motionScale)
      );
    } else {
      setLayerVisible(layers.s3Mid, false);
      setLayerVisible(layers.s3Near, false);
    }

    // ------------------------------------------------------------------
    // TRANSITION 3 -> 4: One-Way Vertical Tilt Past Horizontal Timber Beam
    // ------------------------------------------------------------------
    if (p >= T3_START && p <= T3_END) {
      const bt = invLerp(T3_START, T3_END, p);
      const beamTy = lerp(-86, 86, bt);
      setLayerVisible(layers.w3Beam, true);
      setTransform(layers.w3Beam, 0, beamTy, 1.03);

      // Reveal Scene 4 from top edge downward strictly inside the opaque horizontal beam (cy +/- 17%)
      const cy = 50 + beamTy;
      const bottomClip = clamp(100 - cy, 0, 100);
      scenes.s4.style.clipPath = bottomClip > 0.05 ? `inset(0 0 ${bottomClip.toFixed(2)}% 0)` : 'none';
    } else {
      setLayerVisible(layers.w3Beam, false);
      if (s4Active) scenes.s4.style.clipPath = 'none';
    }

    // ------------------------------------------------------------------
    // SCENE 4: Ban công quán nhìn ra phố cổ & Đặt bàn (p = 0.76 .. 1.00)
    // ------------------------------------------------------------------
    if (s4Active) {
      const t4 = invLerp(T3_START, 1.0, p);
      setTransform(
        layers.s4Scene,
        lerp(-0.8, 0.8, t4) * motionScale - px * 0.4,
        lerp(-1.6, 0.8, t4) * motionScale - py * 0.28,
        lerp(1.12, 1.06, t4 * motionScale)
      );

      // z-mid (carved Hội An wooden balcony railing anchored bottom -> clamp ty >= 0)
      setLayerVisible(layers.s4Mid, true);
      setTransform(
        layers.s4Mid,
        px * 0.85,
        lerp(18, 1.2, smoothstep(0.05, 0.92, t4)) + Math.max(0, py * 0.45 + 0.4),
        1.03
      );

      // z-near (balcony veranda eaves & glowing lanterns anchored top-left & top-right -> outward clamp ty <= 0)
      setLayerVisible(layers.s4Near, true);
      setTransform(
        layers.s4Near,
        px * 1.45,
        lerp(-9, -2.5, t4) + Math.min(0, py * 0.9 - 0.5),
        lerp(1.09, 1.02, t4 * motionScale)
      );
    } else {
      setLayerVisible(layers.s4Mid, false);
      setLayerVisible(layers.s4Near, false);
    }

    // ------------------------------------------------------------------
    // STORY COPY BEATS
    // ------------------------------------------------------------------
    // Beat 1: Scene 1 rest window (after cover title fades out)
    const b1In = smoothstep(0.075, 0.115, p);
    const b1Out = 1 - smoothstep(0.185, 0.215, p);
    const b1Op = Math.min(b1In, b1Out);
    setBeat(beats.b1, b1Op, lerp(18, 0, b1In) * motionScale - lerp(0, 14, 1 - b1Out) * motionScale);

    // Beat 2: Scene 2 rest window (Sông Hoài)
    const b2In = smoothstep(0.305, 0.345, p);
    const b2Out = 1 - smoothstep(0.46, 0.495, p);
    const b2Op = Math.min(b2In, b2Out);
    setBeat(beats.b2, b2Op, lerp(18, 0, b2In) * motionScale - lerp(0, 14, 1 - b2Out) * motionScale);

    // Beat 3: Scene 3 rest window (Quầy cà phê muối)
    const b3In = smoothstep(0.595, 0.635, p);
    const b3Out = 1 - smoothstep(0.72, 0.755, p);
    const b3Op = Math.min(b3In, b3Out);
    setBeat(beats.b3, b3Op, lerp(18, 0, b3In) * motionScale - lerp(0, 14, 1 - b3Out) * motionScale);

    // Beat 4: Scene 4 Finale (Ban công & Đặt bàn)
    const b4In = smoothstep(0.85, 0.90, p);
    setBeat(beats.b4, b4In, lerp(20, 0, b4In) * motionScale, true);
  }

  // Scroll tracking
  function readScrollProgress() {
    if (hasFixedP) return clamp(paramP, 0, 1);
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    return clamp(window.scrollY / maxScroll, 0, 1);
  }

  function syncScrollFromTarget() {
    targetP = readScrollProgress();
  }

  window.addEventListener('scroll', syncScrollFromTarget, { passive: true });
  window.addEventListener('resize', () => {
    syncScrollFromTarget();
    render(currentP);
  });

  if (finePointer && !isScreenshot) {
    window.addEventListener(
      'pointermove',
      (e) => {
        if (reducedMotion) return;
        const nx = (e.clientX / window.innerWidth) * 2 - 1;
        const ny = (e.clientY / window.innerHeight) * 2 - 1;
        ptrTargetX = clamp(nx, -1, 1);
        ptrTargetY = clamp(ny, -1, 1);
      },
      { passive: true }
    );
  }

  reducedMotionQuery.addEventListener('change', (e) => {
    if (params.get('reducedMotion') !== '1') {
      reducedMotion = e.matches;
      render(currentP);
    }
  });

  // Top-left wordmark scrolls cleanly back to top
  brandTopLink.addEventListener('click', (e) => {
    e.preventDefault();
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
  });

  // Native <dialog> wiring (Thực đơn & Đặt bàn)
  const reserveDialog = document.getElementById('dialog-reserve');
  const menuDialog = document.getElementById('dialog-menu');
  const reserveForm = document.getElementById('reserve-form');
  const reserveSuccess = document.getElementById('reserve-success');
  const reserveSummary = document.getElementById('reserve-summary');
  const reserveDateInput = document.getElementById('reserve-date');

  if (reserveDateInput) {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const iso = `${yyyy}-${mm}-${dd}`;
    reserveDateInput.min = iso;
    reserveDateInput.value = iso;
  }

  function openDialogById(id) {
    const dlg = document.getElementById(id);
    if (dlg && typeof dlg.showModal === 'function' && !dlg.open) {
      dlg.showModal();
    }
  }

  document.querySelectorAll('[data-open-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => openDialogById(btn.getAttribute('data-open-dialog')));
  });

  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dlg = btn.closest('dialog');
      if (dlg && dlg.open) dlg.close();
    });
  });

  [reserveDialog, menuDialog].forEach((dlg) => {
    if (!dlg) return;
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  const menuToReserve = document.getElementById('menu-to-reserve');
  if (menuToReserve) {
    menuToReserve.addEventListener('click', () => {
      if (menuDialog && menuDialog.open) menuDialog.close();
      openDialogById('dialog-reserve');
    });
  }

  if (reserveForm) {
    reserveForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(reserveForm);
      const name = String(fd.get('name') || '').trim();
      const date = String(fd.get('date') || '').trim();
      const time = String(fd.get('time') || '').trim();
      const guests = String(fd.get('guests') || '').trim();
      const seating = String(fd.get('seating') || '').trim();
      const code = `PH-${Math.floor(1000 + Math.random() * 9000)}`;

      reserveSummary.textContent = `Cảm ơn ${name}. Mã đặt bàn ${code} đã được ghi nhận cho ${guests} vào lúc ${time} ngày ${date} tại ${seating}.`;
      reserveForm.hidden = true;
      reserveSuccess.hidden = false;
    });
  }

  const reserveAnother = document.getElementById('reserve-another');
  if (reserveAnother) {
    reserveAnother.addEventListener('click', () => {
      reserveForm.reset();
      if (reserveDateInput && reserveDateInput.min) reserveDateInput.value = reserveDateInput.min;
      reserveSuccess.hidden = true;
      reserveForm.hidden = false;
    });
  }

  // Boot Readiness & Offscreen 4K Warm-Decode
  function waitForImage(img, timeoutMs = 6000) {
    if (!img || (img.complete && img.naturalWidth > 0)) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        img.removeEventListener('load', finish);
        img.removeEventListener('error', finish);
        resolve();
      };
      img.addEventListener('load', finish, { once: true });
      img.addEventListener('error', finish, { once: true });
      setTimeout(finish, timeoutMs);
    });
  }

  function warmDecodeOffscreenLayers() {
    const allImgs = Array.from(document.querySelectorAll('#canvas-cover img'));
    for (const img of allImgs) {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {});
      }
    }
  }

  async function boot() {
    if (isScreenshot) {
      loader.classList.add('is-instant-hidden');
      currentP = targetP;
      render(currentP);

      // Wait for visible scene images + fonts + 2 RAF frames before marking screenshot-ready
      const visibleImgs = Array.from(document.querySelectorAll('#canvas-cover img')).filter((img) => {
        const cs = getComputedStyle(img);
        const parentCs = img.parentElement ? getComputedStyle(img.parentElement) : null;
        return cs.visibility !== 'hidden' && (!parentCs || parentCs.visibility !== 'hidden');
      });
      await Promise.all([
        ...visibleImgs.map((img) => waitForImage(img, 12000)),
        document.fonts ? document.fonts.ready : Promise.resolve(),
      ]);
      render(currentP);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      document.body.id = 'screenshot-ready';
      return;
    }

    // Normal interactive boot: gate strictly on Beat-0 <img> load + fonts
    render(currentP);
    const beat0Imgs = [layers.s1Scene, layers.s1Mid, layers.s1Near];
    await Promise.all([
      ...beat0Imgs.map((img) => waitForImage(img, 6000)),
      document.fonts ? document.fonts.ready : Promise.resolve(),
    ]);

    loader.classList.add('is-ready');
    setTimeout(warmDecodeOffscreenLayers, 150);

    // Smooth animation loop
    const tick = () => {
      const smoothing = reducedMotion ? 1 : 0.14;
      currentP += (targetP - currentP) * smoothing;
      if (Math.abs(targetP - currentP) < 0.00005) currentP = targetP;

      ptrX += (ptrTargetX - ptrX) * 0.08;
      ptrY += (ptrTargetY - ptrY) * 0.08;

      render(currentP);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  boot();
})();
