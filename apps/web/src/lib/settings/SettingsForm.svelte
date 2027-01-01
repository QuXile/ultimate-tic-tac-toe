<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import SettingBar from './SettingBar.svelte';
  import InlineSetting from './InlineSetting.svelte';
  import { appliedFields, currentDraft, type FieldDraft } from './form';
  import { checkSettings, withDefaults, type SettingDef, type SettingValue, type Settings } from '@uttt/core';

  let {
    defs,
    group,
    icons,
    controls,
    values: source,
    disabled = false,
    reading = false,
    headings,
    defaults = {},
    scope,
    help,
    validate,
    onapply,
    extraFor,
  }: {
    defs: readonly SettingDef[];
    group?: string;
    icons?: Readonly<Record<string, ComponentProps<typeof InlineSetting>['icon']>>;
    controls?: Readonly<Record<string, ComponentProps<typeof InlineSetting>['locate']>>;
    values: Settings;
    disabled?: boolean;
    reading?: boolean;
    defaults?: Settings;
    scope?: string;
    help?: Snippet;
    headings?: Readonly<Record<string, string>>;
    validate?: (input: Settings) => ReturnType<typeof checkSettings>;
    onapply: (changes: Settings) => void | Promise<boolean>;
    extraFor?: (def: SettingDef, values: Settings) => string;
  } = $props();

  let draft = $state.raw<FieldDraft>();
  const saved = $derived(withDefaults(defs, source));
  const editing = $derived(currentDraft(draft, saved, reading));
  const values = $derived(editing ? { ...source, ...editing.next } : source);
  $effect.pre(() => {
    if (draft && !editing) draft = undefined;
  });
  const checked = $derived(validate?.(values) ?? checkSettings(defs, values));
  const complete = $derived({ ...values, ...withDefaults(defs, values) });

  const initial = $derived(withDefaults(defs, defaults));
  const unchanged = $derived(defs.every(({ key }) => complete[key] === initial[key] && saved[key] === initial[key]));

  function apply(next: Settings) {
    if (disabled || reading) return;
    const request = draft;
    if (defs.every(({ key }) => saved[key] === next[key])) {
      draft = undefined;
      return;
    }
    const pending = onapply(next);
    // 同步修改直接读取生效值。等待房间响应时只清理本次提交，保留之后的输入。
    if (!pending) draft = undefined;
    else pending.then(ok => { if (ok && draft === request) draft = undefined; });
  }

  function reset() {
    draft = { base: saved, next: initial };
    apply(initial);
  }

  function update(def: SettingDef, value: SettingValue, settled: boolean) {
    draft = { base: saved, next: { ...editing?.next, [def.key]: value } };
    if (settled && checked.ok) apply(appliedFields(defs, saved, checked.values));
  }
</script>

<div class="in-place">
  <SettingBar {group} {scope} {reading} {help} disabled={disabled || unchanged} onreset={reset}/>
  {#each defs as field (field.key)}
    {#if !field.visibleWhen || field.visibleWhen(complete)}
      {#if headings?.[field.key]}<h4>{headings[field.key]}</h4>{/if}
      <InlineSetting {field} values={complete} icon={icons?.[field.key]} locate={controls?.[field.key]} {reading} {disabled}
        error={checked.errors[field.key]} extra={extraFor?.(field, values)}
        onchange={(value, settled) => update(field, value, settled)}/>
    {/if}
  {/each}
</div>

<style>
  .in-place { display: grid; min-width: 0; gap: 3px; }
  h4 {
    display: flex; align-items: center; gap: 10px; margin: 10px 0 2px;
    color: var(--accent-strong); font-size: 13px; font-weight: 600;
  }
  h4::after { content: ''; height: 1px; background: var(--line); flex: 1; }
</style>
