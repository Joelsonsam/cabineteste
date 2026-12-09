import { db, defaultLead, getSetting, setSetting, uid, type BoothEvent } from './core/db';
import { DEFAULT_FORMAT, defaultWindows } from './core/formats';
import { setSound } from './core/sound';
import { renderBuiltinFrame, todayLine } from './core/builtin-frames';
import { loadTotemPrefs, saveTotemPrefs, TOTEM_DEFAULTS, type TotemPrefs } from './core/totem';

export type Route =
  | { name: 'events' }
  | { name: 'setup'; id: string | null }
  | { name: 'booth' }
  | { name: 'gallery' }
  | { name: 'settings' }
  | { name: 'diagnostics' };

export type ThemePref = 'auto' | 'light' | 'dark';

type Toast = { id: number; text: string; tone: 'ok' | 'error' | 'info' };

export const app = $state({
  route: { name: 'events' } as Route,
  history: [] as Route[],
  events: [] as BoothEvent[],
  activeId: null as string | null,
  sound: true,
  theme: 'auto' as ThemePref,
  totem: { ...TOTEM_DEFAULTS } as TotemPrefs,
  station: '',
  ready: false,
  toasts: [] as Toast[],
});

export const activeEvent = () => app.events.find((e) => e.id === app.activeId) ?? null;

let routedAt = 0;

export function go(route: Route, replace = false) {
  if (!replace) app.history.push(app.route);
  app.route = route;
  routedAt = Date.now();
}

export function back(): boolean {
  if (Date.now() - routedAt < 600) return true;
  const prev = app.history.pop();
  if (!prev) return false;
  app.route = prev;
  routedAt = Date.now();
  return true;
}

export function home() {
  app.history = [];
  app.route = { name: 'events' };
  routedAt = Date.now();
}

let toastSeq = 0;
export function toast(text: string, tone: Toast['tone'] = 'ok', ms = 2600) {
  const id = ++toastSeq;
  app.toasts.push({ id, text, tone });
  setTimeout(() => {
    app.toasts = app.toasts.filter((t) => t.id !== id);
  }, ms);
}

export async function loadAll() {
  app.events = await db.events.orderBy('updatedAt').reverse().toArray();
  app.activeId = await getSetting<string | null>('activeEvent', null);
  if (app.activeId && !app.events.some((e) => e.id === app.activeId)) app.activeId = null;
  app.sound = await getSetting('sound', true);
  app.theme = await getSetting<ThemePref>('theme', 'auto');
  app.totem = await loadTotemPrefs();
  app.station = await getSetting('station', '');
  setSound(app.sound);
  app.ready = true;
}

export async function setActive(id: string | null) {
  app.activeId = id;
  await setSetting('activeEvent', id);
}

export async function setSoundPref(on: boolean) {
  app.sound = on;
  setSound(on);
  await setSetting('sound', on);
}

export async function setStation(address: string) {
  app.station = address.trim();
  await setSetting('station', app.station);
}

export async function setThemePref(t: ThemePref) {
  app.theme = t;
  await setSetting('theme', t);
}

export function newEventDraft(): BoothEvent {
  const now = Date.now();
  return {
    id: uid(),
    name: '',
    accent: '#FF5E1F',
    format: DEFAULT_FORMAT,
    frame: null,
    frameName: null,
    windows: defaultWindows(DEFAULT_FORMAT, DEFAULT_FORMAT === 'tirinha' ? 3 : 1),
    filter: 'original',
    countdown: 3,
    groupTimer: 10,
    flash: false,
    autoSave: true,
    camera: 'environment',
    mirrorPreview: true,
    lead: defaultLead(),
    maxCopies: 1,
    liveFrame: true,
    createdAt: now,
    updatedAt: now,
  };
}

export const DEMO_NAME = 'Cabine Mude!';

export async function openDemoEvent(): Promise<string> {
  const found = app.events.find((e) => e.demo);
  if (found) {
    await setActive(found.id);
    return found.id;
  }
  const ev = newEventDraft();
  ev.name = DEMO_NAME;
  ev.demo = true;
  ev.signature = true;
  ev.hashtag = '';
  ev.accent = '#FF5E1F';
  ev.lead = { ...defaultLead(), mode: 'optional', email: false };
  ev.maxCopies = 2;
  const poses = ev.format === 'tirinha' ? 3 : 1;
  const line = todayLine();
  const out = await renderBuiltinFrame(ev.format, poses, ev.name, { style: 'roxo', line });
  ev.frame = out.blob;
  ev.frameName = 'Moldura pronta: Roxo Mude!';
  ev.windows = out.windows;
  ev.builtin = { style: 'roxo', line };
  await saveEvent(ev);
  await setActive(ev.id);
  return ev.id;
}

export async function saveEvent(ev: BoothEvent) {
  const row = { ...$state.snapshot(ev), updatedAt: Date.now() } as BoothEvent;
  row.frame = ev.frame;
  row.logo = ev.logo ?? null;
  await db.events.put(row);
  app.events = await db.events.orderBy('updatedAt').reverse().toArray();
}

export async function setTotemPrefs(p: Partial<TotemPrefs>) {
  app.totem = { ...app.totem, ...p };
  await saveTotemPrefs($state.snapshot(app.totem) as TotemPrefs);
}
