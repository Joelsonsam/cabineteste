<script lang="ts">
  import { onDestroy, onMount, tick as nextTick } from 'svelte';
  import { fade } from 'svelte/transition';
  import { activeEvent, app, go, home, toast } from '../state.svelte';
  import { Camera, listCameras, preferExternal } from '../core/camera';
  import { coverRect, exportSheet, renderSheet, renderUnit, thumbnail, FILTERS, type FilterId } from '../core/compose';
  import { db, uid, type BoothSession, type Lead, type PairLayout } from '../core/db';
  import { FORMATS } from '../core/formats';
  import { resolutionSize, rotateBitmap } from '../core/totem';
  import { shutter, tick } from '../core/sound';
  import { fileStamp, mixHex, slug, vibrate } from '../core/util';
  import { isNative, saveToGallery } from '../platform';
  import { printOut, usesStation } from '../core/printing';
  import { stationStatus } from '../core/station';
  import { guardTap, sessionCode } from '../core/util';
  import { activeLeadConfig, cleanLead, emptyLead, firstNameOf, formatPhone, isBlank, maskEmail, maskPhone, validateLead, type LeadErrors } from '../core/lead';
  import type { StationJobState } from '../core/station';
  import UnitPreview from '../ui/UnitPreview.svelte';
  import PinPad from '../ui/PinPad.svelte';
  import TotemKeyboard from '../ui/TotemKeyboard.svelte';
  import Icon from '../ui/Icon.svelte';

  const ev = activeEvent()!;
  const spec = FORMATS[ev.format];
  const prefs = app.totem;

  type Phase = 'attract' | 'lead' | 'live' | 'countdown' | 'review' | 'building' | 'done';
  let phase: Phase = $state('attract');
  const layout: PairLayout = ev.format === 'polaroid' ? (ev.pairLayout ?? 'repetir') : 'repetir';
  const twoPoses = layout === 'duas-poses';
  const shotWins = twoPoses ? [ev.windows[0], ev.windows[0]] : ev.windows;
  let photos: (ImageBitmap | null)[] = $state(shotWins.map(() => null));
  let lastUnit: ImageBitmap | null = null;
  let pending: { bmp: ImageBitmap; at: number; name: string } | null = $state(null);
  let flushing = false;
  let current = $state(0);
  let count = $state(0);
  let flashPulse = $state(0);
  let filter: FilterId = $state(ev.filter);
  let retakes = $state(0);
  let cameraReady = $state(false);
  let cameraError: string | null = $state(null);
  let session: BoothSession | null = $state(null);
  let doneUrl: string | null = $state(null);
  let printed = $state(false);
  let printState: StationJobState | 'idle' | 'espera' = $state('idle');
  let printAhead = $state(0);
  let pinOpen = $state(false);
  let copies = $state(1);
  const maxCopies = Math.max(1, ev.maxCopies ?? 1);
  const leadCfg = activeLeadConfig(ev.lead);
  let lead: Lead = $state(emptyLead());
  let leadErrors: LeadErrors = $state({});
  let guest: Lead | null = $state(null);
  const firstName = $derived(firstNameOf(guest));
  const sendTo = $derived.by(() => {
    if (!ev.sendLater || !guest) return '';
    const ph = leadCfg?.phone ? maskPhone(guest.phone) : '';
    if (ph) return `Também vamos mandar sua foto no WhatsApp ${ph} depois do evento.`;
    const em = leadCfg?.email ? maskEmail(guest.email) : '';
    return em ? `Também vamos mandar sua foto no e-mail ${em} depois do evento.` : '';
  });
  const overlay = !!(ev.liveFrame !== false && ev.frame && ev.windows.length === 1);
  const frameSrc = ev.frame && ev.windows.length === 1 ? URL.createObjectURL(ev.frame) : null;
  const frameUrl = overlay ? frameSrc : null;
  const logoUrl = ev.logo ? URL.createObjectURL(ev.logo) : null;
  const hashtag = (ev.hashtag ?? '').trim();
  const pickup = (ev.pickup ?? '').trim();
  const signed = !!(ev.signature || ev.demo);
  const deep = mixHex(ev.accent, '#121212', 0.74);
  const mirrorLive = prefs.attractLive && ev.windows.length === 1;
  let attractVideo: HTMLVideoElement | null = $state(null);
  let attractOn = $state(false);
  let attractFail = $state(false);
  let sampleH = $state(0);
  let attractW = $state(0);
  let menuOpen = $state(false);

  let video: HTMLVideoElement;
  const camera = new Camera();
  let frameBmp: ImageBitmap | null = null;
  let token = { cancelled: false };
  let lastTouch = Date.now();
  let phaseAt = Date.now();
  $effect(() => {
    phase;
    phaseAt = Date.now();
  });
  const settled = () => Date.now() - phaseAt > 800;
  let idleTimer = 0;

  let areaW = $state(0);
  let areaH = $state(0);
  const win = $derived(shotWins[current] ?? shotWins[0]);
  const stage = $derived.by(() => {
    if (!areaW || !areaH || !win) return { w: 0, h: 0 };
    const ratio = overlay ? spec.unitPx[0] / spec.unitPx[1] : win.w / win.h;
    return areaW / areaH > ratio ? { w: areaH * ratio, h: areaH } : { w: areaW, h: areaW / ratio };
  });
  const box = $derived.by(() => {
    if (!overlay || !win) return { x: 0, y: 0, w: stage.w, h: stage.h };
    const kx = stage.w / spec.unitPx[0];
    const ky = stage.h / spec.unitPx[1];
    return { x: win.x * kx, y: win.y * ky, w: win.w * kx, h: win.h * ky };
  });
  const swap = prefs.rotation === 90 || prefs.rotation === 270;
  function vstyle(bw: number, bh: number) {
    const w = swap ? bh : bw;
    const h = swap ? bw : bh;
    return `width:${w}px;height:${h}px;left:${(bw - w) / 2}px;top:${(bh - h) / 2}px;transform:${prefs.mirror ? 'scaleX(-1) ' : ''}rotate(${prefs.rotation}deg)`;
  }
  const videoStyle = $derived(vstyle(box.w, box.h));
  const mirror = $derived.by(() => {
    const [uw, uh] = spec.unitPx;
    let h = sampleH;
    let w = (h * uw) / uh;
    const maxW = attractW * 0.84;
    if (maxW && w > maxW) {
      w = maxW;
      h = (w * uh) / uw;
    }
    const w0 = ev.windows[0];
    const win = w0 ? { x: (w0.x / uw) * w, y: (w0.y / uh) * h, w: (w0.w / uw) * w, h: (w0.h / uh) * h } : { x: 0, y: 0, w, h };
    return { w, h, win };
  });
  let proofW = $state(0);
  let proofH = $state(0);
  const proofAspect: [number, number] = twoPoses ? [spec.unitPx[0] * 2 + 48, spec.unitPx[1]] : spec.unitPx;
  let doneAspect: [number, number] = $state(spec.unitPx);
  const doneFit = $derived.by(() => {
    const [w, h] = doneAspect;
    const k = proofW && proofH ? Math.min(proofW / w, proofH / h) : 0;
    return `width:${w * k}px;height:${h * k}px`;
  });
  const proofFit = $derived.by(() => {
    const [w, h] = proofAspect;
    const k = proofW && proofH ? Math.min(proofW / w, proofH / h) : 0;
    return `width:${w * k}px;height:${h * k}px`;
  });
  const canPrint = prefs.guestPrint;
  const printBusy = $derived(printState === 'enviando' || printState === 'fila' || printState === 'imprimindo');
  const printTitle = $derived(
    printState === 'erro'
      ? 'Não conseguimos imprimir'
      : printState === 'espera'
      ? 'Sua foto entra na próxima impressão'
      : printState === 'pronta'
      ? `Retire sua foto ${pickup || 'na impressora'}`
      : printState === 'fila' && printAhead > 0
        ? `Na fila, ${printAhead} antes da sua`
        : printState === 'imprimindo'
          ? 'Imprimindo sua foto'
          : printState === 'enviando' || printState === 'fila'
            ? 'Enviando para a impressora'
            : firstName
              ? `Ficou ótima, ${firstName}!`
              : 'Sua foto está pronta'
  );
  const countdownSeconds = Math.max(3, ev.countdown || 3);

  const multi = shotWins.length > 1;
  const miniUnits = twoPoses ? [[0], [1]] : [shotWins.map((_, i) => i)];
  const [unitW, unitH] = spec.unitPx;
  const slotStyle = (i: number) => {
    const w = shotWins[i];
    return `left:${(w.x / unitW) * 100}%;top:${(w.y / unitH) * 100}%;width:${(w.w / unitW) * 100}%;height:${(w.h / unitH) * 100}%`;
  };
  const showCopies = $derived(canPrint && maxCopies > 1 && layout !== 'juntar' && !printed);
  const COOL_MS = 180000;

  function paint(node: HTMLCanvasElement, bmp: ImageBitmap | null) {
    const draw = (b: ImageBitmap | null) => {
      if (!b) return;
      node.width = 240;
      node.height = Math.max(1, Math.round((240 * b.height) / b.width));
      try {
        node.getContext('2d')!.drawImage(b, 0, 0, node.width, node.height);
      } catch {
        return;
      }
    };
    draw(bmp);
    return { update: draw };
  }

  async function ensureCamera() {
    cameraReady = false;
    cameraError = null;
    if (camera.live && (await camera.attach(video))) {
      cameraReady = true;
      return;
    }
    await startCamera();
  }

  async function wakeAttract() {
    if (!mirrorLive || phase !== 'attract') return;
    await nextTick();
    const el = attractVideo;
    if (!el) return;
    try {
      if (!(camera.live && (await camera.attach(el)))) await openCamera(el);
      attractOn = phase === 'attract';
      attractFail = false;
    } catch {
      attractFail = true;
    }
  }

  async function openCamera(el: HTMLVideoElement) {
    let deviceId = prefs.cameraId;
    if (!deviceId) {
      const pick = preferExternal(await listCameras());
      deviceId = pick?.deviceId || null;
    }
    await camera.start('user', el, { deviceId, ...resolutionSize(prefs.resolution) });
  }

  async function startCamera() {
    cameraReady = false;
    cameraError = null;
    try {
      await openCamera(video);
      cameraReady = true;
    } catch (e) {
      cameraError = (e as Error).message;
    }
  }

  function touch() {
    lastTouch = Date.now();
  }

  let idleLeft = $state(0);

  function idleLimit() {
    if (pinOpen || menuOpen) return Infinity;
    if (phase === 'live') return cameraError ? 30 : prefs.idleSeconds;
    if (phase === 'review') return prefs.idleSeconds;
    if (phase === 'lead') return prefs.idleSeconds + 40;
    if (phase === 'done') return printState === 'erro' || printBusy ? Infinity : Math.max(20, Math.min(30, prefs.idleSeconds));
    return Infinity;
  }

  function checkIdle() {
    if (pending && Date.now() - pending.at > 120000) flushPending();
    if (!mirrorLive && phase === 'attract' && camera.live && Date.now() - phaseAt > COOL_MS) camera.stop();
    const left = idleLimit() - (Date.now() - lastTouch) / 1000;
    idleLeft = left <= 10 && left > 0 ? Math.ceil(left) : 0;
    if (left <= 0) toAttract();
  }

  onMount(() => {
    if (ev.frame) createImageBitmap(ev.frame).then((b) => (frameBmp = b));
    window.addEventListener('pointerdown', touch, true);
    window.addEventListener('keydown', touch, true);
    idleTimer = window.setInterval(checkIdle, 1000);
    wakeAttract();
    const onBack = (e: Event) => e.preventDefault();
    window.addEventListener('cabine:back', onBack);
    const vis = () => {
      if (document.hidden) {
        token.cancelled = true;
        camera.stop();
        cameraReady = false;
        attractOn = false;
        if (phase !== 'done' && phase !== 'building') toAttract();
      } else if (phase === 'attract') {
        wakeAttract();
      }
    };
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.removeEventListener('pointerdown', touch, true);
      window.removeEventListener('keydown', touch, true);
      window.removeEventListener('cabine:back', onBack);
      document.removeEventListener('visibilitychange', vis);
      clearInterval(idleTimer);
    };
  });

  onDestroy(() => {
    token.cancelled = true;
    camera.stop();
    photos.forEach((p) => p?.close());
    frameBmp?.close();
    if (pending) flushPending();
    lastUnit?.close();
    if (frameSrc) URL.revokeObjectURL(frameSrc);
    if (logoUrl) URL.revokeObjectURL(logoUrl);
    if (doneUrl) URL.revokeObjectURL(doneUrl);
  });

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  function resetPhotos() {
    photos.forEach((p) => p?.close());
    photos = shotWins.map(() => null);
    current = 0;
  }

  function leave() {
    if (settled()) toAttract();
  }

  function toAttract() {
    token.cancelled = true;
    count = 0;
    cameraReady = false;
    resetPhotos();
    retakes = 0;
    filter = ev.filter;
    session = null;
    printed = false;
    printState = 'idle';
    copies = 1;
    lead = emptyLead();
    leadErrors = {};
    field = leadFields[0] ?? 'name';
    guest = null;
    if (doneUrl) URL.revokeObjectURL(doneUrl);
    doneUrl = null;
    phase = 'attract';
    wakeAttract();
  }

  async function begin() {
    if (!settled()) return;
    touch();
    attractOn = false;
    if (leadCfg) {
      phase = 'lead';
      return;
    }
    await toCamera();
  }

  async function toCamera() {
    phase = 'live';
    await nextTick();
    await ensureCamera();
  }

  type FieldKey = 'name' | 'phone' | 'email' | 'company';
  const FIELD_LABEL: Record<FieldKey, string> = { name: 'Nome', phone: 'WhatsApp', email: 'E-mail', company: 'Empresa' };
  const FIELD_MODE = { name: 'name', phone: 'tel', email: 'email', company: 'text' } as const;
  const leadFields = (['name', 'phone', 'email', 'company'] as FieldKey[]).filter((k) => leadCfg?.[k]);
  let field: FieldKey = $state(leadFields[0] ?? 'name');

  function typeKey(k: string) {
    const v = lead[field];
    if (field === 'phone') {
      lead.phone = formatPhone(v.replace(/\D/g, '') + k);
    } else if (field === 'email') {
      if ((k.startsWith('@') && v.includes('@')) || v.length + k.length > 80) return;
      lead.email = v + k;
    } else {
      if (k === ' ' && (!v || v.endsWith(' '))) return;
      if (v.length >= 60) return;
      lead[field] = v + (!v || v.endsWith(' ') ? k.toUpperCase() : k);
    }
    if (leadErrors[field]) leadErrors = { ...leadErrors, [field]: undefined };
  }

  function eraseKey() {
    if (field === 'phone') lead.phone = formatPhone(lead.phone.replace(/\D/g, '').slice(0, -1));
    else lead[field] = lead[field].slice(0, -1);
  }

  function nextField() {
    const i = leadFields.indexOf(field);
    if (i < leadFields.length - 1) field = leadFields[i + 1];
    else submitLead();
  }

  function submitLead(skip = false) {
    if (!settled() || !leadCfg) return;
    if (skip || (leadCfg.mode === 'optional' && isBlank(lead))) {
      guest = null;
      toCamera();
      return;
    }
    const errs = validateLead(leadCfg, lead);
    leadErrors = errs;
    const bad = leadFields.find((k) => errs[k]);
    if (bad) field = bad;
    if (Object.keys(errs).length) return;
    guest = cleanLead(lead);
    toCamera();
  }

  async function crop(bmp: ImageBitmap, index: number): Promise<ImageBitmap> {
    const w = shotWins[index];
    const c = document.createElement('canvas');
    c.width = w.w;
    c.height = w.h;
    const ctx = c.getContext('2d')!;
    const src = coverRect(bmp.width, bmp.height, w.w, w.h);
    ctx.drawImage(bmp, src.x, src.y, src.w, src.h, 0, 0, w.w, w.h);
    bmp.close();
    return createImageBitmap(c);
  }

  async function shoot() {
    if (!cameraReady || phase !== 'live' || !settled()) return;
    const t = { cancelled: false };
    token = t;
    phase = 'countdown';
    const todo = photos.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0);
    for (let n = 0; n < todo.length; n++) {
      current = todo[n];
      for (let s = countdownSeconds; s > 0; s--) {
        if (t.cancelled) return;
        count = s;
        touch();
        tick(false);
        await sleep(1000);
      }
      if (t.cancelled) return;
      count = 0;
      flashPulse++;
      shutter();
      vibrate(30);
      try {
        const raw = await rotateBitmap(await camera.shoot(video, false, true), prefs.rotation);
        photos[current] = await crop(raw, current);
      } catch {
        toast('A câmera não respondeu. Tente de novo.', 'error');
        phase = 'live';
        return;
      }
      if (n < todo.length - 1) await sleep(700);
    }
    if (t.cancelled) return;
    cameraReady = false;
    phase = 'review';
  }

  async function retake() {
    if (!settled()) return;
    retakes++;
    resetPhotos();
    phase = 'live';
    await nextTick();
    await ensureCamera();
  }

  const name = () => `${slug(ev.name)}-${fileStamp(new Date(session?.createdAt ?? Date.now()))}.jpg`;

  async function approve() {
    if (!settled()) return;
    phase = 'building';
    await sleep(60);
    try {
      const unitOf = (ph: (ImageBitmap | null)[]) => renderUnit({ format: ev.format, windows: ev.windows, photos: ph, frame: frameBmp, filter, eventName: ev.name, accent: ev.accent });
      const unit = unitOf(twoPoses ? [photos[0]] : photos);
      let sheet: Blob;
      let thumb: Blob;
      if (twoPoses) {
        const second = unitOf([photos[1]]);
        sheet = await exportSheet(unit, ev.format, { second });
        thumb = await thumbnail(renderSheet(unit, ev.format, { second }), 1100);
        doneAspect = spec.sheetPx;
      } else {
        sheet = await exportSheet(unit, ev.format, { single: layout === 'unica' });
        thumb = await thumbnail(unit, 900);
        doneAspect = spec.unitPx;
      }
      if (layout === 'juntar') {
        lastUnit?.close();
        lastUnit = await createImageBitmap(unit as HTMLCanvasElement);
      }
      const s: BoothSession = {
        id: uid(),
        eventId: ev.id,
        createdAt: Date.now(),
        filter,
        sheet,
        thumb,
        prints: 0,
        savedToGallery: false,
        ...(guest ? { lead: { ...guest } } : {}),
      };
      await db.sessions.add(s);
      session = s;
      doneUrl = URL.createObjectURL(thumb);
      resetPhotos();
      phase = 'done';
      touch();
      if (isNative && ev.autoSave) {
        saveToGallery(sheet, name())
          .then(() => db.sessions.update(s.id, { savedToGallery: true }))
          .catch(() => undefined);
      }
    } catch {
      toast('Não foi possível montar a foto. Toque em Ficou ótima de novo.', 'error', 3600);
      phase = 'review';
    }
  }

  async function flushPending() {
    if (!pending || flushing) return;
    const p = pending;
    pending = null;
    flushing = true;
    try {
      const sheet = await exportSheet(p.bmp, ev.format);
      await printOut(sheet, ev.format, p.name);
    } catch {
      toast('A foto em espera não foi impressa. Confira a impressora.', 'error', 4000);
    } finally {
      p.bmp.close();
      flushing = false;
    }
  }

  async function printPaired() {
    if (!session || !lastUnit) return;
    printed = true;
    if (!pending) {
      pending = { bmp: lastUnit, at: Date.now(), name: name() };
      lastUnit = null;
      printState = 'espera';
      session.prints += 1;
      await db.sessions.update(session.id, { prints: session.prints });
      return;
    }
    const first = pending;
    pending = null;
    printState = 'enviando';
    try {
      const sheet = await exportSheet(first.bmp, ev.format, { second: lastUnit });
      await printOut(sheet, ev.format, name(), (s, pos) => {
        printState = s;
        printAhead = pos ?? 0;
        touch();
      });
      printState = 'pronta';
      session.prints += 1;
      await db.sessions.update(session.id, { prints: session.prints });
    } catch {
      pending = first;
      printed = false;
      printState = 'erro';
      return;
    }
    first.bmp.close();
  }

  function askPrint() {
    if (!session || printed || !settled()) return;
    if (layout === 'juntar') {
      printPaired();
      return;
    }
    if (!guardTap('print')) return;
    print(showCopies ? copies : 1);
  }

  async function print(n: number) {
    if (!session || printed) return;
    printed = true;
    printState = 'enviando';
    try {
      for (let i = 0; i < n; i++) {
        await printOut(session.sheet, ev.format, n > 1 ? name().replace('.jpg', `-${i + 1}.jpg`) : name(), (s, pos) => {
          printState = s === 'pronta' && i < n - 1 ? 'imprimindo' : s;
          printAhead = pos ?? 0;
          touch();
        });
      }
      printState = 'pronta';
      session.prints += n;
      await db.sessions.update(session.id, { prints: session.prints });
    } catch {
      printed = false;
      printState = 'erro';
    }
  }

  let holdTimer = 0;
  function cornerDown() {
    holdTimer = window.setTimeout(() => {
      vibrate(20);
      pinOpen = true;
    }, 2000);
  }
  function cornerUp() {
    clearTimeout(holdTimer);
  }

  let opStatus: { ok: boolean | null; text: string } = $state({ ok: null, text: 'Verificando impressora…' });
  let opSessions = $state(0);

  async function refreshOperator() {
    opSessions = await db.sessions.where('eventId').equals(ev.id).count().catch(() => 0);
    if (!usesStation()) {
      opStatus = { ok: null, text: 'Impressão pelo Android (sem estação configurada)' };
      return;
    }
    opStatus = { ok: null, text: 'Verificando a estação…' };
    try {
      const s = await stationStatus(app.station);
      opStatus = s.pausada
        ? { ok: false, text: 'Estação pausada' }
        : { ok: true, text: `Estação ok · ${s.foto || 'impressora não escolhida'}${s.folhas >= 0 ? ` · ${s.folhas} folhas` : ''}${s.fila ? ` · ${s.fila} na fila` : ''}` };
    } catch (e) {
      opStatus = { ok: false, text: `Estação sem resposta: ${(e as Error).message}` };
    }
  }

  function operator(to: 'gallery' | 'settings' | 'events') {
    menuOpen = false;
    toAttract();
    if (to === 'events') home();
    else go({ name: to });
  }
</script>

<section class="totem force-dark" style="--frame-ratio:{spec.unitPx[0] / spec.unitPx[1]};--deep:{deep}">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="corner" onpointerdown={cornerDown} onpointerup={cornerUp} onpointerleave={cornerUp} onpointercancel={cornerUp}></div>

  {#if phase === 'attract'}
    <button class="attract" onclick={begin} in:fade={{ duration: 200 }} bind:clientWidth={attractW}>
      <span class="brand">
        {#if logoUrl}<img class="logo" src={logoUrl} alt={ev.name} />{:else}<span class="event-name">{ev.name}</span>{/if}
      </span>
      <span class="sample">
        {#if mirrorLive && !attractFail}
          <span class="sample-in" bind:clientHeight={sampleH}></span>
          <span class="mirror" class:bare={!frameSrc} style="width:{mirror.w}px;height:{mirror.h}px">
            <span class="mirror-win" class:on={attractOn} style="left:{mirror.win.x}px;top:{mirror.win.y}px;width:{mirror.win.w}px;height:{mirror.win.h}px">
              <!-- svelte-ignore a11y_media_has_caption -->
              <video bind:this={attractVideo} style={vstyle(mirror.win.w, mirror.win.h)} playsinline muted autoplay></video>
            </span>
            {#if frameSrc}<img class="live-frame" src={frameSrc} alt="" />{/if}
          </span>
        {:else}
          <UnitPreview class="sample-canvas" format={ev.format} windows={ev.windows} frame={ev.frame} eventName={ev.name} accent={ev.accent} resolution={0.3} numbers={false} />
        {/if}
      </span>
      <span class="cta"><span class="dot"></span>Toque para tirar sua foto</span>
      <span class="hint">{hashtag || (shotWins.length === 1 ? 'Sua foto em segundos' : `${shotWins.length} poses em segundos`)}</span>
    </button>
  {:else if phase === 'lead' && leadCfg}
    <form class="lead" in:fade={{ duration: 180 }} onsubmit={(e) => { e.preventDefault(); submitLead(); }} novalidate>
      <p class="title">Antes da foto</p>
      <p class="lead-sub">{leadCfg.mode === 'required' ? 'Preencha seus dados para continuar.' : 'Se quiser, deixe seus dados. Dá para pular.'}</p>
      <div class="fields">
        {#each leadFields as k (k)}
          <button type="button" class="lf" class:on={field === k} class:bad={leadErrors[k]} onclick={() => guardTap('field') && (field = k)}>
            <span class="lf-label">{FIELD_LABEL[k]}</span>
            <span class="lf-value">{lead[k]}{#if field === k}<i class="caret"></i>{/if}</span>
          </button>
          {#if leadErrors[k]}<em class="lf-err">{leadErrors[k]}</em>{/if}
        {/each}
        <label class="consent" class:bad={leadErrors.consent}>
          <input type="checkbox" bind:checked={lead.consent} />
          <span class="box"><Icon name="check" size={28} stroke={3} /></span>
          <span class="consent-text">{leadCfg.consent}{#if leadErrors.consent}<em>{leadErrors.consent}</em>{/if}</span>
        </label>
        {#if leadCfg.marketing && (leadCfg.phone || leadCfg.email)}
          <label class="consent">
            <input type="checkbox" bind:checked={lead.marketing} />
            <span class="box"><Icon name="check" size={28} stroke={3} /></span>
            <span class="consent-text">{leadCfg.marketing} <span class="opt">Opcional</span></span>
          </label>
        {/if}
      </div>
      <TotemKeyboard mode={FIELD_MODE[field]} caps={(field === 'name' || field === 'company') && (!lead[field] || lead[field].endsWith(' '))} enterLabel={field === leadFields[leadFields.length - 1] ? 'Pronto' : 'Próximo'} onkey={typeKey} onback={eraseKey} onenter={nextField} />
      <div class="actions">
        {#if leadCfg.mode === 'optional'}
          <button type="button" class="big ghost" onclick={() => submitLead(true)}>Pular</button>
        {:else}
          <button type="button" class="big ghost" onclick={leave}><Icon name="back" size={36} />Voltar</button>
        {/if}
        <button type="submit" class="big accent grow"><Icon name="camera" size={40} />Ir para a foto</button>
      </div>
    </form>
  {:else if phase === 'live' || phase === 'countdown'}
    <div class="capture">
      <div class="head" class:counting={phase === 'countdown'}>
        {#if phase === 'countdown'}
          <p class="look"><Icon name="up" size={32} stroke={2.6} />{count === 1 ? 'Sorria!' : 'Olhe para a câmera'}</p>
        {/if}
        {#if multi}
          <div class="minis" aria-hidden="true">
            {#each miniUnits as unit, u (u)}
              <div class="mini" style="width:{(4.6 * unitW) / unitH}em">
                {#each unit as i (i)}
                  <span class="slot" class:shot={!!photos[i]} class:now={i === current && !photos[i]} style={slotStyle(i)}>
                    {#if photos[i]}<canvas use:paint={photos[i]}></canvas>{/if}
                  </span>
                {/each}
              </div>
            {/each}
          </div>
        {/if}
        <div class="head-main">
          {#if phase === 'countdown' && count > 0}
            {#key count}<span class="count">{count}</span>{/key}
          {:else if multi}
            <p>Pose {current + 1} de {shotWins.length}</p>
          {:else if phase === 'live'}
            <p>{firstName ? `${firstName}, fique dentro ${frameUrl ? 'da moldura' : 'do quadro'}` : `Fique dentro ${frameUrl ? 'da moldura' : 'do quadro'}`}</p>
          {/if}
        </div>
      </div>
      <div class="area" bind:clientWidth={areaW} bind:clientHeight={areaH}>
        <div class="stage" class:counting={phase === 'countdown'} class:overlay style="width:{stage.w}px;height:{stage.h}px">
          <div class="win" style="left:{box.x}px;top:{box.y}px;width:{box.w}px;height:{box.h}px">
            <!-- svelte-ignore a11y_media_has_caption -->
            <video bind:this={video} style={videoStyle} playsinline muted autoplay></video>
          </div>
          {#if frameUrl}<img class="live-frame" src={frameUrl} alt="" />{/if}
          {#if cameraError}
            <div class="msg"><Icon name="alert" size={48} /><p>A câmera não respondeu. Chame a equipe.</p><button class="big ghost" onclick={startCamera}>Tentar de novo</button></div>
          {:else if !cameraReady}
            <div class="msg"><span class="spinner"></span><p class="calm-line">Ligando a câmera…</p></div>
          {/if}
          {#key flashPulse}{#if flashPulse > 0}<div class="flash"></div>{/if}{/key}
        </div>
      </div>
      <div class="actions">
        {#if phase === 'live'}
          <button class="big ghost" onclick={leave}><Icon name="back" size={36} />Voltar</button>
          <button class="big accent grow" onclick={shoot} disabled={!cameraReady}>
            <Icon name="camera" size={40} />{shotWins.length > 1 ? 'Começar' : 'Tirar foto'}
          </button>
        {/if}
      </div>
    </div>
  {:else if phase === 'review' || phase === 'building'}
    <div class="review" in:fade={{ duration: 150 }}>
      <p class="title">{firstName ? `Ficou boa, ${firstName}?` : 'Ficou boa?'}</p>
      <div class="proof-wrap" bind:clientWidth={proofW} bind:clientHeight={proofH}>
        <div class="proof" style={proofFit}>
          {#if twoPoses}
            <div class="pair">
              {#each [0, 1] as i (i)}
                <UnitPreview class="proof-canvas" format={ev.format} windows={ev.windows} frame={ev.frame} photos={[photos[i]]} {filter} eventName={ev.name} accent={ev.accent} resolution={0.4} numbers={false} />
              {/each}
            </div>
          {:else}
            <UnitPreview class="proof-canvas" format={ev.format} windows={ev.windows} frame={ev.frame} {photos} {filter} eventName={ev.name} accent={ev.accent} resolution={0.5} numbers={false} />
          {/if}
        </div>
      </div>
      <div class="filters">
        {#each FILTERS as f (f.id)}
          <button class:on={filter === f.id} onclick={() => guardTap('filter') && (filter = f.id)} disabled={phase === 'building'}>{f.name}</button>
        {/each}
      </div>
      <div class="actions">
        {#if prefs.maxRetakes > 0}
          <button class="big ghost" onclick={retake} disabled={phase === 'building' || retakes >= prefs.maxRetakes}><Icon name="retake" size={40} />{retakes >= prefs.maxRetakes ? 'Sem novas fotos' : 'Tirar de novo'}</button>
        {/if}
        <button class="big accent grow" onclick={approve} disabled={phase === 'building'}>
          {#if phase === 'building'}<span class="spinner small"></span>Preparando{:else}<Icon name="check" size={40} stroke={2.4} />Ficou ótima{/if}
        </button>
      </div>
    </div>
  {:else if phase === 'done'}
    <div class="done" in:fade={{ duration: 200 }}>
      <p class="title">{printTitle}</p>
      {#if printState === 'erro' && session}<p class="sub err"><Icon name="alert" size={30} /><span>Sua foto está salva. Mostre o código <b>#{sessionCode(session.id)}</b> para a equipe.</span></p>{/if}
      {#if sendTo && printState !== 'erro'}<p class="sub calm">{sendTo}</p>{/if}
      {#if printState === 'espera'}<p class="sub calm">Ela sai na mesma folha da foto do próximo convidado. Se ninguém vier em 2 minutos, sai sozinha.</p>{/if}
      <div class="proof-wrap" bind:clientWidth={proofW} bind:clientHeight={proofH}>
        {#if doneUrl}<img class="final" src={doneUrl} alt="Sua foto" style={doneFit} />{/if}
      </div>
      {#if showCopies}
        <div class="copies-row">
          <span class="cr-label">Cópias</span>
          <button class="step" onclick={() => guardTap('copies') && (copies = Math.max(1, copies - 1))} disabled={copies <= 1} aria-label="Menos uma cópia"><Icon name="minus" size={30} stroke={2.4} /></button>
          <span class="num" aria-live="polite">{copies}</span>
          <button class="step" onclick={() => guardTap('copies') && (copies = Math.min(maxCopies, copies + 1))} disabled={copies >= maxCopies} aria-label="Mais uma cópia"><Icon name="plus" size={30} stroke={2.4} /></button>
          <span class="cr-max">até {maxCopies}</span>
        </div>
      {/if}
      <div class="actions">
        {#if canPrint}
          <button class="big accent grow" onclick={askPrint} disabled={printed}>
            {#if printBusy}<span class="spinner small"></span>Imprimindo{:else if printState === 'pronta'}<Icon name="check" size={40} />Enviada{:else}<Icon name="print" size={40} />{printState === 'erro' ? 'Tentar de novo' : showCopies && copies > 1 ? `Imprimir ${copies}` : 'Imprimir'}{/if}
          </button>
        {/if}
        <button class="big ghost" class:grow={!canPrint} onclick={leave}>{canPrint && !printed && printState !== 'erro' ? 'Não imprimir' : 'Concluir'}</button>
      </div>
    </div>
  {/if}

  <div class="foot">
    {#if phase !== 'attract' && (hashtag || !ev.demo)}<p class="foot-main">{hashtag || ev.name}</p>{/if}
    {#if signed}<p class="sign">Uma experiência <b>Mude!</b></p>{/if}
  </div>

  {#if idleLeft > 0 && phase !== 'countdown' && phase !== 'building' && phase !== 'attract'}
    <button class="idle-warn" transition:fade={{ duration: 150 }} onclick={touch}>
      <span class="iw-title">Ainda está aí?</span>
      <span class="iw-sub">Voltando ao início em {idleLeft} s. Toque para continuar.</span>
    </button>
  {/if}

  {#if pinOpen}
    <PinPad pin={prefs.pin} oncancel={() => (pinOpen = false)} onsuccess={() => { pinOpen = false; menuOpen = true; refreshOperator(); }} />
  {/if}

  {#if menuOpen}
    <div class="menu-scrim">
      <div class="menu">
        <p class="title">Operador</p>
        <div class="status">
          <p><span class="led" class:ok={opStatus.ok} class:bad={opStatus.ok === false}></span>{opStatus.text}</p>
          <p class="muted-line">{opSessions} {opSessions === 1 ? 'foto' : 'fotos'} neste evento{pending ? ' · 1 polaroid em espera' : ''}</p>
          {#if cameraError}<p class="muted-line">Câmera: {cameraError}</p>{/if}
          {#if prefs.pin === '1234'}<p class="warn-line">O PIN ainda é o padrão 1234. Troque em Ajustes e diagnóstico.</p>{/if}
          {#if phase !== 'attract'}<p class="warn-line">Um convidado está no meio da foto. Galeria, eventos e ajustes levam ele de volta ao início.</p>{/if}
        </div>
        {#if pending}
          <button class="big accent" onclick={() => { menuOpen = false; flushPending(); }}><Icon name="print" size={32} />Imprimir foto em espera</button>
        {/if}
        <button class="big ghost" onclick={() => operator('gallery')}><Icon name="gallery" size={32} />Galeria do evento</button>
        <button class="big ghost" onclick={() => operator('events')}><Icon name="layers" size={32} />Trocar de evento</button>
        <button class="big ghost" onclick={() => operator('settings')}><Icon name="settings" size={32} />Ajustes e diagnóstico</button>
        <button class="big accent" onclick={() => (menuOpen = false)}>Voltar ao totem</button>
      </div>
    </div>
  {/if}
</section>

<style>
  .totem {
    --t-bg: #121212;
    --t-raised: #1d1d1d;
    --t-text: #f2f2f0;
    --t-soft: #c9c9c9;
    --t-muted: #a8a8a8;
    --t-faint: #8f8f8f;
    --t-idle: #6f6f6f;
    --t-danger: #ff5c6c;
    --t-danger-text: #ffa3ad;
    --t-warn: #ffcf7a;
    --t-ok: #34c27a;
    --t-mude: #ff5e1f;
    --on-accent: var(--on-accent-lg);
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    overflow: hidden;
    background: var(--t-bg);
    color: var(--t-text);
    font-size: 16px;
    font-size: calc(10px + 1.4vw);
  }
  .corner {
    position: absolute;
    top: 0;
    left: 0;
    width: 120px;
    height: 120px;
    z-index: 40;
  }
  .attract {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    width: 100%;
    display: grid;
    grid-template-rows: auto 52vh auto auto 1fr;
    justify-items: center;
    align-items: center;
    padding: 4vh 2em 0;
    text-align: center;
    background: radial-gradient(ellipse at 50% 42%, rgba(var(--accent-rgb), 0.3), transparent 62%), linear-gradient(180deg, var(--deep) 0%, var(--t-bg) 72%);
  }
  .brand {
    display: grid;
    place-items: center;
    min-height: 4.5em;
  }
  .logo {
    display: block;
    max-width: 62vw;
    max-height: 9vh;
    object-fit: contain;
  }
  .event-name {
    font-size: 2em;
    font-weight: 500;
    letter-spacing: -0.02em;
    line-height: 1.1;
  }
  .sample {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    padding: 2.5vh 0;
  }
  .sample-in {
    position: absolute;
    top: 2.5vh;
    bottom: 2.5vh;
    left: 0;
    width: 1px;
    pointer-events: none;
  }
  .mirror {
    position: relative;
    display: block;
    box-shadow: 0 1.5em 3em rgba(0, 0, 0, 0.6);
  }
  .mirror.bare {
    background: var(--t-text);
  }
  .mirror-win {
    position: absolute;
    overflow: hidden;
    background: #000;
  }
  .mirror-win video {
    opacity: 0;
    transition: opacity 0.6s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .mirror-win.on video {
    opacity: 1;
  }
  .sample :global(.sample-canvas) {
    height: 100%;
    width: auto;
    max-width: 80vw;
    transform: rotate(-3deg);
    box-shadow: 0 1.5em 3em rgba(0, 0, 0, 0.6);
  }
  .cta {
    display: inline-flex;
    align-items: center;
    min-height: 3.5em;
    padding: 0 2em;
    border-radius: 9999px;
    background: var(--accent);
    color: var(--on-accent);
    font-size: 1.5em;
    font-weight: 500;
    animation: pulse 2.4s ease-in-out infinite;
  }
  .dot {
    width: 0.6em;
    height: 0.6em;
    margin-right: 0.6em;
    border-radius: 50%;
    background: currentColor;
  }
  @keyframes pulse {
    0%, 100% { transform: scale(1); }
    50% { transform: scale(1.05); }
  }
  .hint {
    margin-top: 1em;
    color: var(--t-muted);
  }
  .capture,
  .review,
  .done {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    padding: 3vh 1.5em 22vh;
  }
  .foot {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 4.5vh;
    display: grid;
    justify-items: center;
    grid-gap: 0.5em;
    gap: 0.5em;
    text-align: center;
    pointer-events: none;
  }
  .foot-main {
    color: var(--t-faint);
    font-size: 1.1em;
  }
  .sign {
    color: var(--t-muted);
    font-size: 0.95em;
    letter-spacing: 0.01em;
  }
  .sign b {
    color: var(--t-mude);
    font-weight: 700;
  }
  .calm-line {
    color: var(--t-muted);
    font-size: 1.1em;
  }
  .head {
    flex: none;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    grid-template-areas: 'mini main .';
    align-items: center;
    grid-column-gap: 1em;
    column-gap: 1em;
    min-height: 3.5em;
    font-size: 1.25em;
  }
  .head.counting {
    grid-template-areas: 'look look look' 'mini main .';
    grid-row-gap: 0.2em;
    row-gap: 0.2em;
  }
  .look {
    grid-area: look;
    justify-self: center;
    display: inline-flex;
    align-items: center;
    color: var(--accent);
    font-size: 1.3em;
    font-weight: 500;
  }
  .look :global(svg) {
    width: 1.2em;
    height: 1.2em;
    margin-right: 0.35em;
  }
  .head-main {
    grid-area: main;
    justify-self: center;
    text-align: center;
  }
  .minis {
    grid-area: mini;
    justify-self: start;
    display: flex;
  }
  .mini {
    position: relative;
    height: 4.6em;
    background: var(--t-text);
    border-radius: 0.15em;
    box-shadow: 0 0.3em 0.8em rgba(0, 0, 0, 0.5);
  }
  .mini + .mini {
    margin-left: 0.5em;
  }
  .slot {
    position: absolute;
    overflow: hidden;
    background: #3d3d3d;
  }
  .slot.now {
    background: var(--accent);
  }
  .slot canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  .count {
    display: block;
    font-size: 6.5em;
    line-height: 0.95;
    font-weight: 600;
    color: #fff;
    font-variant-numeric: tabular-nums;
    animation: pop 0.45s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .area {
    flex: 1 1 0;
    min-height: 0;
    margin: 1.5vh 0 2.5vh;
    display: grid;
    place-items: center;
  }
  .stage {
    position: relative;
    overflow: hidden;
    border-radius: 1em;
    background: #000;
  }
  .stage.counting {
    box-shadow: 0 0 0 0.3em var(--accent);
  }
  video {
    position: absolute;
    object-fit: cover;
  }
  .msg {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    grid-gap: 1em;
    gap: 1em;
    padding: 2em;
    text-align: center;
  }
  @keyframes pop {
    from { transform: scale(1.4); opacity: 0; }
    to { transform: scale(1); opacity: 1; }
  }
  .flash {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: #fff;
    animation: flash 0.4s ease-out forwards;
  }
  @keyframes flash {
    from { opacity: 0.95; }
    to { opacity: 0; }
  }
  .actions {
    flex: none;
    display: flex;
    align-items: center;
    min-height: 5em;
  }
  .actions > :global(* + *) {
    margin-left: 1em;
  }
  .big {
    min-width: 5.5em;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 4em;
    padding: 0 1.2em;
    border-radius: 9999px;
    white-space: nowrap;
    font-size: 1.4em;
    font-weight: 500;
  }
  .big :global(svg) {
    width: 1.3em;
    height: 1.3em;
    margin-right: 0.5em;
  }
  .big:disabled {
    opacity: 0.45;
  }
  .accent {
    background: var(--accent);
    color: var(--on-accent);
  }
  .ghost {
    box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.25);
  }
  .big:active {
    transform: scale(0.97);
  }
  .grow {
    flex: 1;
  }
  .title {
    text-align: center;
    font-size: 2em;
    font-weight: 500;
    letter-spacing: -0.02em;
  }
  .sub {
    margin-top: 0.4em;
    text-align: center;
    color: var(--t-danger-text);
    font-size: 1.1em;
  }
  .sub.err {
    display: flex;
    align-items: flex-start;
    justify-content: center;
    text-align: left;
    gap: 0.5em;
    color: var(--t-danger-text);
    line-height: 1.4;
  }
  .sub.err b {
    font-family: var(--mono);
    font-weight: 500;
    color: #fff;
  }
  .idle-warn {
    position: absolute;
    left: 1.5em;
    right: 1.5em;
    top: 38vh;
    z-index: 48;
    display: grid;
    gap: 0.4em;
    padding: 1.6em 1.4em;
    border-radius: 1em;
    background: var(--t-text);
    color: var(--t-bg);
    text-align: center;
    box-shadow: 0 1.2em 3em rgba(0, 0, 0, 0.5);
  }
  .iw-title {
    font-size: 2em;
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  .iw-sub {
    font-size: 1.15em;
    color: #3d3d3d;
  }
  .status {
    display: grid;
    gap: 0.4em;
    padding: 1em 1.1em;
    border-radius: 0.8em;
    background: var(--t-raised);
    box-shadow: inset 0 0 0 1px #2e2e2e;
    line-height: 1.4;
  }
  .status p {
    display: flex;
    align-items: center;
    gap: 0.6em;
  }
  .led {
    flex: none;
    width: 0.7em;
    height: 0.7em;
    border-radius: 50%;
    background: var(--t-idle);
  }
  .led.ok {
    background: var(--t-ok);
  }
  .led.bad {
    background: var(--t-danger);
  }
  .muted-line {
    color: var(--t-muted);
    font-size: 0.9em;
  }
  .warn-line {
    color: var(--t-warn);
    font-size: 0.9em;
  }
  .proof-wrap {
    flex: 1 1 0;
    min-height: 0;
    margin: 2vh 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .proof {
    box-shadow: 0 1em 2.5em rgba(0, 0, 0, 0.6);
  }
  .pair {
    display: flex;
    gap: 2.6%;
    width: 100%;
    height: 100%;
  }
  .pair :global(.proof-canvas) {
    flex: 1;
    min-width: 0;
  }
  .sub.calm {
    color: var(--t-soft);
  }
  .proof :global(.proof-canvas) {
    width: 100%;
    height: 100%;
  }
  .final {
    display: block;
    box-shadow: 0 1em 2.5em rgba(0, 0, 0, 0.6);
  }
  .filters {
    display: flex;
    justify-content: center;
    margin-bottom: 2.5vh;
  }
  .filters button {
    min-height: 3em;
    padding: 0 1.5em;
    margin: 0 0.4em;
    border-radius: 9999px;
    font-size: 1.1em;
    box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.2);
    color: var(--t-soft);
  }
  .filters button.on {
    background: var(--t-text);
    color: #262626;
    box-shadow: none;
  }
  .spinner {
    display: inline-block;
    width: 3em;
    height: 3em;
    border-radius: 50%;
    border: 0.25em solid rgba(255, 255, 255, 0.2);
    border-top-color: var(--accent);
    animation: spin 0.9s linear infinite;
  }
  .spinner.small {
    width: 1em;
    height: 1em;
    margin-right: 0.5em;
    border-color: currentColor;
    border-right-color: transparent;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .menu-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 45;
    display: grid;
    place-items: center;
    background: rgba(14, 14, 14, 0.985);
  }
  .menu {
    display: grid;
    grid-gap: 1em;
    gap: 1em;
    width: 90vw;
    max-width: 26em;
  }
  .menu .title {
    margin-bottom: 0.5em;
  }
  .stage.overlay {
    background: transparent;
    border-radius: 0.4em;
  }
  .win {
    position: absolute;
    overflow: hidden;
    background: #000;
  }
  .live-frame {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .lead {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    padding: 3vh 1.5em 14vh;
    overflow-y: auto;
  }
  .lead-sub {
    margin-top: 0.3em;
    text-align: center;
    color: var(--t-muted);
    font-size: 1.1em;
  }
  .fields {
    display: grid;
    grid-gap: 0.5em;
    gap: 0.5em;
    margin: 2.5vh 0 2vh;
  }
  .lf {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 2.7em;
    padding: 0 0.8em;
    border-radius: 0.6em;
    background: var(--t-raised);
    box-shadow: inset 0 0 0 2px #333;
    font-size: 1.2em;
    text-align: left;
  }
  .lf.on {
    box-shadow: inset 0 0 0 2px var(--accent);
    background: #222;
  }
  .lf.bad {
    box-shadow: inset 0 0 0 2px var(--t-danger);
  }
  .lf-label {
    flex: none;
    width: 5.2em;
    color: var(--t-muted);
    font-size: 0.85em;
  }
  .lf-value {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: #fff;
  }
  .caret {
    display: inline-block;
    width: 2px;
    height: 1.1em;
    margin-left: 1px;
    vertical-align: -0.15em;
    background: var(--accent);
    animation: caret 1s steps(1) infinite;
  }
  @keyframes caret {
    50% { opacity: 0; }
  }
  .lf-err,
  .consent em {
    display: block;
    margin-top: -0.2em;
    color: var(--t-danger-text);
    font-style: normal;
    font-size: 0.9em;
  }
  .consent .opt {
    color: var(--t-faint);
    white-space: nowrap;
  }
  .consent {
    position: relative;
    display: flex;
    align-items: flex-start;
    gap: 0.8em;
    padding-top: 0.4em;
    color: var(--t-soft);
    font-size: 1em;
    line-height: 1.4;
  }
  .consent input {
    position: absolute;
    opacity: 0;
    width: 1px;
    height: 1px;
  }
  .consent .box {
    flex: none;
    display: grid;
    place-items: center;
    width: 2.2em;
    height: 2.2em;
    border-radius: 0.5em;
    border: 2px solid #5a5a5a;
    color: transparent;
  }
  .consent .box :global(svg) {
    width: 1.4em;
    height: 1.4em;
  }
  .consent input:checked + .box {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }
  .consent input:focus-visible + .box {
    outline: 2px solid #fff;
    outline-offset: 2px;
  }
  .consent.bad .box {
    border-color: var(--t-danger);
  }
  .lead .actions {
    margin-top: 2vh;
  }
  .copies-row {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 2.5vh;
    font-size: 1.25em;
  }
  .cr-label {
    margin-right: 1em;
    color: var(--t-soft);
  }
  .cr-max {
    margin-left: 1em;
    color: var(--t-faint);
    font-size: 0.85em;
  }
  .step {
    display: grid;
    place-items: center;
    width: 2.8em;
    height: 2.8em;
    border-radius: 50%;
    box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.3);
  }
  .step :global(svg) {
    width: 1.1em;
    height: 1.1em;
  }
  .step:disabled {
    opacity: 0.3;
  }
  .num {
    min-width: 1.6em;
    text-align: center;
    font-size: 2em;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
</style>
