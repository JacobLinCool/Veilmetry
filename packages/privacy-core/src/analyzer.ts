import type { ModelProvider, PrivacyAnnotation, PrivacyInput } from './contracts.js'
import { validateAnnotations, validateInput } from './validation.js'

export class PrivacyAnalyzer {
  constructor(private readonly provider: ModelProvider) {}

  async analyze(input: PrivacyInput): Promise<readonly PrivacyAnnotation[]> {
    const validated = validateInput(input)
    const modelInput = validated.kind === 'image'
      ? { ...validated, rgba: validated.rgba.slice() }
      : { ...validated }
    const annotations = await this.provider.analyze(modelInput)
    return validateAnnotations(validated, annotations)
  }
}
