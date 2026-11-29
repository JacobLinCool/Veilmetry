<script lang="ts">
  import { useI18n } from '#lib/i18n/index.js';
  import { tick } from 'svelte';
  import { ChevronDown, Clock3, MapPin, Trash2, UserRound } from '@lucide/svelte';
  import { DISCLOSURE_LEVELS, PRIVACY_CATEGORIES, type DisclosureLevel, type PrivacyCategory, type PrivacyPolicy } from '@veilmetry/privacy-core';
  import { categoryLabel, levelLabel, type PrivacyProfile } from '#lib/workbench.ts';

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

  const { t, formatNumber } = useI18n();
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
  <h2 class="section-title" id="policy-title">{t('policy.auto')}</h2>
  <p class="help-text" id="policy-scope">{t('policy.scope', { min, max })}</p>
  <div class="profile-select">
    <label class="select-control">
      <span class="sr-only">{t('policy.profiles')}</span>
      <select data-testid="profile-select" value={profileId} onchange={(event) => onProfile(event.currentTarget.value)}>
        {#each profiles as profile (profile.id)}<option value={profile.id}>{profile.name}</option>{/each}
        {#each custom as profile (profile.id)}<option value={profile.id}>{profile.name}</option>{/each}
        <option value="" disabled>{t('policy.unsaved')}</option>
      </select>
      <ChevronDown size={15} aria-hidden="true" />
    </label>
    <button type="button" class="button bordered" bind:this={saveButton} data-testid="profile-save"
      onclick={editing ? closeForm : openForm} aria-expanded={editing} aria-controls={editing ? 'profile-form' : undefined}>{t('policy.save')}</button>
    {#if custom.some(({ id }) => id === profileId)}
      <button type="button" class="icon-button" aria-label={t('policy.remove')} title={t('policy.remove')} data-testid="profile-remove" onclick={() => onRemove(profileId)}><Trash2 size={15} /></button>
    {/if}
  </div>

  {#if editing}
    <form class="profile-form" id="profile-form" onsubmit={save}>
      <input class="field" bind:this={profileInput} bind:value={name} maxlength="50" required type="text" aria-label={t('policy.name')} placeholder={t('policy.enterName')} data-testid="profile-name" />
      <button class="button button-primary" type="submit" disabled={!name.trim()} data-testid="profile-confirm">{t('common.save')}</button>
      <button class="button" type="button" onclick={closeForm}>{t('common.cancel')}</button>
    </form>
  {/if}

  <div class="policy-sliders">
    {#each PRIVACY_CATEGORIES as category (category)}
      {@const Icon = icons[category]}
      {@const label = levelLabel(t, category, policy[category])}
      <div class="policy-slider">
        <div class="level-heading">
          <label for={`policy-${category}`}><Icon size={16} strokeWidth={1.75} /> {categoryLabel(t, category)}</label>
          <output for={`policy-${category}`}>{label}</output>
        </div>
        <input
          type="range" id={`policy-${category}`} data-testid={`policy-${category}`} {min} {max} step="1"
          value={policy[category]} aria-valuetext={t('policy.value', { level: policy[category], label })} aria-describedby="policy-scope"
          oninput={(event) => {
            const value = DISCLOSURE_LEVELS.find((level) => level === event.currentTarget.valueAsNumber);
            if (value !== undefined) onUpdate(category, value);
          }}
        />
        <div class="level-ticks" aria-hidden="true">
          {#each DISCLOSURE_LEVELS as level (level)}<span class:current={level === policy[category]}>{formatNumber(level)}</span>{/each}
        </div>
      </div>
    {/each}
  </div>
</section>
