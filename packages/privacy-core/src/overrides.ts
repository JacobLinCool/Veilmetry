import type { PrivacyOverride } from './contracts.js'

export class OverrideManager {
  private readonly edits = new Map<string, PrivacyOverride>()

  /** Ordered from oldest to latest, with the latest edit winning where regions overlap. */
  get overrides(): readonly PrivacyOverride[] {
    return Array.from(this.edits.values(), (edit) => this.copy(edit))
  }

  set(override: PrivacyOverride): void {
    this.edits.delete(override.id)
    this.edits.set(override.id, this.copy(override))
  }

  remove(id: string): boolean {
    return this.edits.delete(id)
  }

  private copy(override: PrivacyOverride): PrivacyOverride {
    const { region } = override
    if (region.kind === 'image-quad') {
      const [a, b, c, d] = region.points
      return { ...override, region: { kind: region.kind, points: [{ ...a }, { ...b }, { ...c }, { ...d }] } }
    }
    return { ...override, region: { ...region } }
  }
}
