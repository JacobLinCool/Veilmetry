# Roadmap

## Release candidate

Keep redaction deterministic, preserve manual overrides, and use the same content for preview and export. Validate the coordinates and levels in model suggestions, report incomplete analyses, and keep the complete manual workflow available. [Requirements, verification, and limits](requirements.md)

## Next verification work

- Test native installation and system share pickers on physical Android, iOS, and desktop devices. Record the browser, version, and available features for each.
- Expand the synthetic benchmark with more Chinese and English formats, text and image mixes, and embedded instructions. Find photos of real faces and landmarks with verifiable licensing and report their results separately.
- Evaluate experimental refinement for meaning preservation, user acceptance, and the rate at which hidden-text checks reject candidates. Keep the standard redacted output independent of refinement.

## Research directions

- Use `PrivacyAnnotation` coordinates and redaction thresholds to train a non-generative ordinal model. Group held-out data by template and image source to keep synthetic variants from appearing on both sides of the train/test split. [Dataset card](../benchmark/DATASET.md)
- Define the reference populations, threat models, and data requirements for joint analysis and quantification so every estimate has a verifiable scope. Start with the reserved Core interfaces and evaluate them before considering product support.
