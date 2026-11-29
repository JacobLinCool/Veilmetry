<script lang="ts">
  import { tick } from 'svelte';
  import { ChevronDown, Clock3, MapPin, Trash2, UserRound } from '@lucide/svelte';
  import { DISCLOSURE_LEVELS, PRIVACY_CATEGORIES, type DisclosureLevel, type PrivacyCategory, type PrivacyPolicy } from '@veilmetry/privacy-core';
  import { categoryLabels, levelLabels, type PrivacyProfile } from '#lib/workbench.ts';

  let { policy, profiles, custom, profileId, onUpdate, onProfile, onSave, onRemove }: {
    policy: PrivacyPolicy;
    profiles: readonly PrivacyProfile[];
    custom: readonly PrivacyProfile[];
    profileId: string;
    onUpdate: (category: PrivacyCategory, level: DisclosureLevel) => void;
    onProfile: (id: string) => void;
    onSave: (name: string) => void;
    onRemove: (id: string) => void;
  } = $props();

  const icons = { identity: UserRound, location: MapPin, time: Clock3 } satisfies Record<PrivacyCategory, typeof UserRound>;
  const min = DISCLOSURE_LEVELS[0];
  const max = DISCLOSURE_LEVELS.at(-1)!;
  let editing = $state(false);
  let name = $state('');
  let profileInput = $state<HTMLInputElement>();
  let saveButton = $state<HTMLButtonElement>();

  async function openForm() {
    editing = true;
    await tick();
    profileInput?.focus();
  }

  async function closeForm() {
    editing = false;
    name = '';
    await tick();
    saveButton?.focus();
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    const label = name.trim();
    if (!label) return;
    onSave(label);
    void closeForm();
  }
</script>

<section class="inspector-section" aria-labelledby="policy-title">
  <h2 class="section-title" id="policy-title">自動遮蔽</h2>
  <p class="help-text" id="policy-scope">只調整 AI 找出的內容。0 保留細節，4 遮蔽最多。</p>
  <div class="profile-select">
    <label class="select-control">
      <span class="sr-only">常用隱私設定</span>
      <select data-testid="profile-select" value={profileId} onchange={(event) => onProfile(event.currentTarget.value)}>
        {#each profiles as profile (profile.id)}<option value={profile.id}>{profile.name}</option>{/each}
        {#each custom as profile (profile.id)}<option value={profile.id}>{profile.name}</option>{/each}
        <option value="" disabled>未儲存的設定</option>
      </select>
      <ChevronDown size={15} aria-hidden="true" />
    </label>
    <button type="button" class="button bordered" bind:this={saveButton} data-testid="profile-save"
      onclick={editing ? closeForm : openForm} aria-expanded={editing} aria-controls={editing ? 'profile-form' : undefined}>儲存設定</button>
    {#if custom.some(({ id }) => id === profileId)}
      <button type="button" class="icon-button" aria-label="移除這組設定" title="移除這組設定" data-testid="profile-remove" onclick={() => onRemove(profileId)}><Trash2 size={15} /></button>
    {/if}
  </div>

  {#if editing}
    <form class="profile-form" id="profile-form" onsubmit={save}>
      <input class="field" bind:this={profileInput} bind:value={name} maxlength="50" required type="text" aria-label="設定名稱" placeholder="輸入設定名稱" data-testid="profile-name" />
      <button class="button button-primary" type="submit" disabled={!name.trim()} data-testid="profile-confirm">儲存</button>
      <button class="button" type="button" onclick={closeForm}>取消</button>
    </form>
  {/if}

  <div class="policy-sliders">
    {#each PRIVACY_CATEGORIES as category (category)}
      {@const Icon = icons[category]}
      <div class="policy-slider">
        <div class="level-heading">
          <label for={`policy-${category}`}><Icon size={16} strokeWidth={1.75} /> {categoryLabels[category]}</label>
          <output for={`policy-${category}`}>{levelLabels[category][policy[category]]}</output>
        </div>
        <input
          type="range" id={`policy-${category}`} data-testid={`policy-${category}`} {min} {max} step="1"
          value={policy[category]} aria-valuetext={`${policy[category]}，${levelLabels[category][policy[category]]}`} aria-describedby="policy-scope"
          oninput={(event) => {
            const value = DISCLOSURE_LEVELS.find((level) => level === event.currentTarget.valueAsNumber);
            if (value !== undefined) onUpdate(category, value);
          }}
        />
        <div class="level-ticks" aria-hidden="true">
          {#each DISCLOSURE_LEVELS as level (level)}<span class:current={level === policy[category]}>{level}</span>{/each}
        </div>
      </div>
    {/each}
  </div>
</section>
