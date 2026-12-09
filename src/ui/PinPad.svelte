<script lang="ts">
  import { guardTap } from '../core/util';
  import { vibrate } from '../core/util';
  import Icon from './Icon.svelte';

  const MAX_TRIES = 5;
  const LOCK_MS = 30000;
  const lockState = (globalThis as unknown as { __pinLock?: { fails: number; until: number } });
  lockState.__pinLock ??= { fails: 0, until: 0 };
  const lock = lockState.__pinLock;

  let { pin, onsuccess, oncancel }: { pin: string; onsuccess: () => void; oncancel: () => void } = $props();

  let typed = $state('');
  let wrong = $state(false);
  let lockedFor = $state(0);

  function tickLock() {
    lockedFor = Math.max(0, Math.ceil((lock.until - Date.now()) / 1000));
    if (lockedFor > 0) setTimeout(tickLock, 500);
  }
  tickLock();

  function press(d: string) {
    if (lockedFor > 0 || typed.length >= pin.length) return;
    wrong = false;
    typed += d;
    if (typed.length === pin.length) {
      if (typed === pin) {
        lock.fails = 0;
        vibrate(20);
        onsuccess();
      } else {
        wrong = true;
        lock.fails += 1;
        if (lock.fails >= MAX_TRIES) {
          lock.fails = 0;
          lock.until = Date.now() + LOCK_MS;
          tickLock();
        }
        vibrate([40, 60, 40]);
        setTimeout(() => (typed = ''), 450);
      }
    }
  }

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
</script>

<div class="scrim" role="dialog" aria-modal="true" aria-label="PIN do operador">
  <div class="pad">
    <p class="title">Área do operador</p>
    <div class="dots" class:wrong>
      {#each Array.from({ length: pin.length }) as _, i (i)}
        <i class:on={i < typed.length}></i>
      {/each}
    </div>
    <p class="note" class:bad={wrong || lockedFor > 0} aria-live="polite">
      {lockedFor > 0 ? `Muitas tentativas. Tente de novo em ${lockedFor} s` : wrong ? 'PIN incorreto' : '\u00a0'}
    </p>
    <div class="keys">
      {#each keys as k, i (i)}
        {#if k === ''}
          <span></span>
        {:else if k === '⌫'}
          <button class="key ghost" aria-label="Apagar" onclick={() => guardTap('pin-back') && (typed = typed.slice(0, -1))}><Icon name="erase" size={30} stroke={2} /></button>
        {:else}
          <button class="key" disabled={lockedFor > 0} onclick={() => guardTap(`pin-${k}`) && press(k)}>{k}</button>
        {/if}
      {/each}
    </div>
    <button class="cancel" onclick={oncancel}>Cancelar</button>
  </div>
</div>

<style>
  .scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    background: rgba(10, 10, 10, 0.94);
    color: #f2f2f0;
  }
  .note {
    min-height: 1.4em;
    margin-top: -0.6em;
    color: #a8a8a8;
    font-size: 1.05em;
  }
  .note.bad {
    color: #ffa3ad;
  }
  .pad {
    display: grid;
    justify-items: center;
    grid-gap: 1.5em;
    gap: 1.5em;
  }
  .title {
    font-size: 1.5em;
    font-weight: 500;
  }
  .dots {
    display: grid;
    grid-auto-flow: column;
    grid-gap: 1em;
    gap: 1em;
  }
  .dots i {
    width: 1em;
    height: 1em;
    border-radius: 50%;
    box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.5);
  }
  .dots i.on {
    background: #f2f2f0;
  }
  .dots.wrong i {
    box-shadow: inset 0 0 0 2px #ff5c6c;
    background: #ff5c6c;
  }
  .keys {
    display: grid;
    grid-template-columns: repeat(3, 4.5em);
    grid-gap: 1em;
    gap: 1em;
  }
  .key {
    width: 3em;
    height: 3em;
    border-radius: 50%;
    font-size: 1.5em;
    font-weight: 500;
    box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.16);
  }
  .key:active {
    background: rgba(255, 255, 255, 0.12);
  }
  .key:disabled {
    opacity: 0.35;
  }
  .ghost {
    display: grid;
    place-items: center;
    color: #a8a8a8;
  }
  .ghost :global(svg) {
    width: 1.1em;
    height: 1.1em;
  }
  .cancel {
    min-height: 3em;
    padding: 0 2em;
    color: #a8a8a8;
  }
</style>
