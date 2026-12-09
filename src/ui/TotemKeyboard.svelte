<script lang="ts">
  import { guardTap } from '../core/util';
  import Icon from './Icon.svelte';

  type Mode = 'name' | 'text' | 'email' | 'tel';
  let {
    mode,
    enterLabel = 'Próximo',
    caps = false,
    onkey,
    onback,
    onenter,
  }: {
    mode: Mode;
    enterLabel?: string;
    caps?: boolean;
    onkey: (s: string) => void;
    onback: () => void;
    onenter: () => void;
  } = $props();

  let accents = $state(false);
  $effect(() => {
    mode;
    accents = false;
  });

  const LETTERS = ['qwertyuiop', 'asdfghjklç', 'zxcvbnm'];
  const EMAIL = ['qwertyuiop-', 'asdfghjkl_', 'zxcvbnm@.'];
  const ACCENTS = ['áàâãéêíóôõ', 'úüç'];
  const DIGITS = '1234567890';
  const DOMAINS = ['@gmail.com', '@hotmail.com', '.com', '.br'];

  const rows = $derived(mode === 'tel' ? [] : mode === 'email' ? EMAIL : accents ? ACCENTS : LETTERS);

  function press(k: string) {
    if (!guardTap(`kb:${k}`, 220)) return;
    onkey(k);
  }
  function back() {
    if (!guardTap('kb:back', 160)) return;
    onback();
  }
  function enter() {
    if (!guardTap('kb:enter', 400)) return;
    onenter();
  }
</script>

<div class="kb" class:tel={mode === 'tel'} class:caps role="group" aria-label="Teclado">
  {#if mode === 'tel'}
    <div class="pad">
      {#each '123456789' as d (d)}<button type="button" class="k" onclick={() => press(d)}>{d}</button>{/each}
      <button type="button" class="k fn" onclick={back} aria-label="Apagar"><Icon name="erase" size={30} stroke={2} /></button>
      <button type="button" class="k" onclick={() => press('0')}>0</button>
      <button type="button" class="k fn enter" onclick={enter}>{enterLabel}</button>
    </div>
  {:else}
    {#if mode === 'email'}
      <div class="row">
        {#each DIGITS as d (d)}<button type="button" class="k" onclick={() => press(d)}>{d}</button>{/each}
      </div>
    {/if}
    {#each rows as row, r (row)}
      <div class="row">
        {#each row as c (c)}<button type="button" class="k" onclick={() => press(c)}>{c}</button>{/each}
        {#if r === rows.length - 1}
          <button type="button" class="k fn wide" onclick={back} aria-label="Apagar"><Icon name="erase" size={30} stroke={2} /></button>
        {/if}
      </div>
    {/each}
    {#if mode === 'email'}
      <div class="row">
        {#each DOMAINS as d (d)}<button type="button" class="k fn dom" onclick={() => press(d)}>{d}</button>{/each}
        <button type="button" class="k fn enter" onclick={enter}>{enterLabel}</button>
      </div>
    {:else}
      <div class="row">
        <button type="button" class="k fn" class:on={accents} onclick={() => guardTap('kb:acc') && (accents = !accents)}>{accents ? 'abc' : 'á ã ç'}</button>
        <button type="button" class="k space" onclick={() => press(' ')} aria-label="Espaço">espaço</button>
        <button type="button" class="k fn enter" onclick={enter}>{enterLabel}</button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .kb {
    flex: none;
    height: 16em;
    grid-auto-rows: 1fr;
    display: grid;
    grid-gap: 0.35em;
    gap: 0.35em;
    padding: 0.6em;
    border-radius: 1em;
    background: #1b1b1b;
    box-shadow: inset 0 0 0 1px #2a2a2a;
    user-select: none;
    -webkit-user-select: none;
    touch-action: manipulation;
  }
  .row {
    display: flex;
  }
  .caps .row:not(:last-child) .k:not(.fn) {
    text-transform: uppercase;
  }
  .row > :global(* + *) {
    margin-left: 0.35em;
  }
  .k {
    flex: 1 1 0;
    min-width: 0;
    display: grid;
    place-items: center;
    border-radius: 0.45em;
    background: #2e2e2e;
    color: #f2f2f0;
    font-size: 1.15em;
    font-weight: 500;
    box-shadow: 0 0.12em 0 #0c0c0c;
  }
  .k:active {
    background: #474747;
    transform: translateY(0.06em);
    box-shadow: none;
  }
  .fn {
    background: #3a3a3a;
    font-size: 0.95em;
    white-space: nowrap;
  }
  .fn :global(svg) {
    width: 1.3em;
    height: 1.3em;
  }
  .fn.on {
    background: #f2f2f0;
    color: #1b1b1b;
  }
  .wide {
    flex-grow: 1.6;
  }
  .space {
    flex-grow: 4;
    color: #9a9a9a;
    font-size: 0.95em;
  }
  .dom {
    font-size: 0.85em;
  }
  .dom:nth-child(-n + 2) {
    flex-grow: 2;
  }
  .enter {
    flex-grow: 2;
    background: #f2f2f0;
    color: #1b1b1b;
  }
  .pad {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    grid-gap: 0.35em;
    gap: 0.35em;
  }
  .pad {
    grid-auto-rows: 1fr;
  }
  .pad .k {
    font-size: 1.5em;
  }
  .pad .enter {
    font-size: 1.05em;
  }
</style>
