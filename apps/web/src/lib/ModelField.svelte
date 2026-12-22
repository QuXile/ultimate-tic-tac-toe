<script lang="ts">
  import type { SettingDef, SettingValue } from '@uttt/core';
  import { modelIssue, type ModelSet } from '../../models/catalog';
  import SettingsForm from './SettingsForm.svelte';

  let { models, value, reading = false, disabled = false, onchange }: {
    models: ModelSet; value?: SettingValue; reading?: boolean; disabled?: boolean; onchange: (id: string) => void;
  } = $props();
  const id = $derived(String(value ?? ''));
  const issue = $derived(modelIssue(id, models));
  const field = $derived.by((): SettingDef => {
    const selected = models.available.find(model => model.id === id);
    const options = models.available.map(m => ({
      value: m.id, label: m.name + (m.heads === 'value' ? ' · 纯价值' : ' · 双头'),
    }));
    if (!selected) options.unshift({ value: id, label: id || '未选择' });
    const description = selected ? (selected.heads === 'value' ? '预测胜、和、负。' : '预测胜、和、负及落子偏好。')
      + (selected.verified ? '已在当前规则下验证。' : '在当前规则下尚未验证。') : '';
    return { key: 'model', label: '模型', type: 'select', default: '', options, description };
  });
</script>

<SettingsForm defs={[field]} values={{ model: id }} reading={reading || !models.available.length} {disabled}
  errors={issue ? { model: issue } : {}} onchange={(_, next) => onchange(String(next))}/>
