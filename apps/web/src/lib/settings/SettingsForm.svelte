<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import SettingBar from './SettingBar.svelte';
  import InlineSetting from './InlineSetting.svelte';
  import { appliedFields, currentDraft, type FieldDraft } from './form';
  import { checkSettings, describeSetting, withDefaults, type SettingDef, type SettingValue, type Settings } from '@uttt/core';

  let {
    defs,
    group,
    icons,
    controls,
    compact = false,
    values: source,
    errors: externalErrors = {},
    disabled = false,
    reading = false,
    headings,
    defaults = {},
    scope,
    help,
    onchange,
    validate,
    onapply,
    extraFor,
  }: {
    defs: readonly SettingDef[];
    group?: string;
    icons?: Readonly<Record<string, ComponentProps<typeof InlineSetting>['icon']>>;
    controls?: Readonly<Record<string, ComponentProps<typeof InlineSetting>['locate']>>;
    compact?: boolean;
    values: Settings;
    errors?: Readonly<Record<string, string>>;
    disabled?: boolean;
    reading?: boolean;
    defaults?: Settings;
    scope?: string;
    help?: Snippet;
    headings?: Readonly<Record<string, string>>;
    onchange?: (key: string, value: SettingValue) => void;
    validate?: (input: Settings) => ReturnType<typeof checkSettings>;
    onapply?: (changes: Settings) => void | Promise<boolean>;
    extraFor?: (def: SettingDef, values: Settings) => string;
  } = $props();

  let draft = $state.raw<FieldDraft>();
  const saved = $derived(withDefaults(defs, source));
  const editing = $derived(currentDraft(draft, saved, reading));
  const values = $derived(editing ? { ...source, ...editing.next } : source);
  $effect.pre(() => {
    if (draft && !editing) draft = undefined;
  });
  const checked = $derived(onapply ? (validate?.(values) ?? checkSettings(defs, values)) : null);
  const errors = $derived(checked?.errors ?? externalErrors);
  const complete = $derived({ ...values, ...withDefaults(defs, values) });

  const initial = $derived(withDefaults(defs, defaults));
  const unchanged = $derived(defs.every(({ key }) => complete[key] === initial[key] && saved[key] === initial[key]));

  function apply(next: Settings) {
    if (!onapply || disabled || reading) return;
    const request = draft;
    if (defs.every(({ key }) => saved[key] === next[key])) {
      draft = undefined;
      return;
    }
    const pending = onapply(next);
    // 同步修改直接读取生效值。等待房间响应时只清理本次提交，保留之后的输入。
    if (!pending) draft = undefined;
    else pending.then(() => { if (draft === request) draft = undefined; });
  }

  function reset() {
    draft = { base: saved, next: initial };
    apply(initial);
  }

  function longestNote(def: SettingDef) {
    if (compact || reading || typeof def.description !== 'function') return '';
    const choices = def.type === 'bool' ? [true, false] : def.options?.map(option => option.value);
    return choices?.map(value => describeSetting(def, { ...values, [def.key]: value }))
      .reduce((a, b) => a.length >= b.length ? a : b, '') ?? '';
  }

  const prefix = $props.id();
  function update(def: SettingDef, value: SettingValue, settled = true) {
    if (!onapply) {
      if (values[def.key] !== value) onchange!(def.key, value);
      return;
    }
    draft = { base: saved, next: { ...editing?.next, [def.key]: value } };
    if (settled && checked?.ok) apply(appliedFields(defs, saved, checked.values));
  }

  function input(def: SettingDef, field: HTMLInputElement, settled: boolean) {
    if (field.value === '') {
      if (!settled) return;
      field.value = String(complete[def.key]);
    }
    const value = field.valueAsNumber;
    update(def, value, settled);
    if (settled) field.value = String(value);
  }
</script>

{#if onapply}
  <div class="in-place">
    <SettingBar {group} {scope} {reading} {help} disabled={disabled || unchanged} onreset={reset}/>
    {#each defs as field (field.key)}
      {#if !field.visibleWhen || field.visibleWhen(complete)}
        {#if headings?.[field.key]}<h4>{headings[field.key]}</h4>{/if}
        <InlineSetting {field} values={complete} icon={icons?.[field.key]} locate={controls?.[field.key]} {reading} {disabled}
          error={errors[field.key]} extra={extraFor?.(field, values)}
          onchange={(value, settled) => update(field, value, settled)}/>
      {/if}
    {/each}
  </div>
{:else}
  {#each defs as def (def.key)}
    {#if !def.visibleWhen || def.visibleWhen(complete)}
      {const value = $derived(complete[def.key])}
      {const error = $derived(errors[def.key])}
      {const note = $derived(compact ? '' : describeSetting(def, values))}
      {const id = $derived(prefix + '-' + def.key)}
      {const attrs = $derived({ id, disabled, 'aria-invalid': !!error, 'aria-describedby': error || note ? id + '-note' : undefined })}
      {#snippet caption()}
        {def.label}
        {#if (def.type === 'int' || def.type === 'float') && def.min !== undefined && def.max !== undefined}
          <small class="num" aria-hidden="true">{def.min} – {def.max.toLocaleString('zh-CN')}</small>
        {/if}
      {/snippet}
      <div class={['field', { switch: def.type === 'bool', compact, reading, invalid: !!error }]}>
        {#if reading}
          <span class="caption">{@render caption()}</span>
          <strong class={['num', { off: value === false }]}>
            {def.type === 'bool' ? value ? '已开启' : '已关闭' : def.options?.find(o => o.value === value)?.label ?? value}
          </strong>
        {:else}
          <label for={id}>{@render caption()}</label>
          {#if def.type === 'bool'}
            <input {...attrs} class="toggle" type="checkbox" checked={value === true}
              onchange={event => update(def, event.currentTarget.checked)} />
          {:else if def.type === 'select'}
            <select {...attrs} value={value}
              onchange={event => update(def, def.options!.find(opt => String(opt.value) === event.currentTarget.value)!.value)}>
              {#each def.options ?? [] as option (option.value)}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          {:else}
            <input {...attrs} type="number" class="num" value={String(value)}
              inputmode={def.type === 'float' ? 'decimal' : 'numeric'}
              min={def.min} max={def.max} step={def.type === 'float' ? 'any' : 1}
              oninput={event => input(def, event.currentTarget, false)}
              onchange={event => input(def, event.currentTarget, true)}
              onkeydown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
              onblur={event => { if (!event.currentTarget.value) event.currentTarget.value = String(value); }}
            />
          {/if}
        {/if}
        {#if note || error}
          {const reserve = $derived(longestNote(def))}
          <span class="tone-note" id="{id}-note">
            {#if reserve}<span class="reserve" aria-hidden="true">{reserve}</span>{/if}
            <span class={{ reserve: !!error }} aria-hidden={!!error}>{note}</span>
            {#if error}<span class="issue" role="alert">{error}</span>{/if}
          </span>
        {/if}
      </div>
    {/if}
  {/each}
{/if}

<style>
  .in-place { display: grid; min-width: 0; gap: 3px; }
  h4 {
    display: flex; align-items: center; gap: 10px; margin: 10px 0 2px;
    color: var(--accent-strong); font-size: 13px; font-weight: 600;
  }
  h4::after { content: ''; height: 1px; background: var(--line); flex: 1; }
  .field {
    display: grid; grid-template-columns: minmax(0, 1fr) var(--value-w); align-items: center;
    gap: 3px var(--sp-3); min-width: 0; align-content: start;
  }
  label, .caption { color: var(--fg); font-weight: 500; transition: color var(--dur); }
  label:has(+ :enabled) { cursor: pointer; }
  small { display: block; font-size: 12px; font-weight: 400; color: var(--fg-3); line-height: 1.4; }
  .tone-note { display: grid; grid-column: 1 / -1; }
  .tone-note > span { grid-area: 1 / 1; }
  .reserve { visibility: hidden; }
  .issue { color: var(--danger); animation: appear var(--quick) var(--ease); }
  .reading { grid-template-columns: minmax(0, 1fr) auto; }
  .reading .caption { font-weight: 450; color: var(--fg-2); }
  .reading strong { font-weight: 650; color: var(--fg); text-align: right; overflow-wrap: anywhere; }
  .reading .off { color: var(--fg-3); font-weight: 450; }
  .reading.compact strong { text-align: left; }
  .field.invalid :is(label, input, select) { color: var(--danger); border-color: var(--danger); }
  input:not([type='checkbox']), .field select {
    width: 100%; font-size: var(--fs-sm); height: var(--control-h); min-width: 0; padding-block: 4px;
  }
  .field :disabled { cursor: not-allowed; opacity: .5; }
  .field input[type='number'] { font-size: var(--fs-md); }
  .compact { align-content: start; font-size: var(--fs-sm); gap: 6px; }
  .compact label { color: var(--fg-2); }
  .compact:not(.switch) { grid-template-columns: minmax(0, 1fr); }
  .field.compact select { width: 100%; padding-inline: 8px; }
  .switch { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 16px; }
  .switch > input, .field:not(.compact) > :is(select, strong) { grid-column: 2; grid-row: 1 / span 2; }
  .field.switch > span:not(.caption) { grid-column: 1; }
  .field:not(.compact):has(> select, > strong) > .tone-note { grid-column: 1; }
  @media (pointer: coarse) {
    .field input[type='number'] { font-size: 16px; }
  }
  @media (max-width: 360px) {
    .field { column-gap: 8px; }
    .field select { padding-inline: 5px; }
  }
</style>
