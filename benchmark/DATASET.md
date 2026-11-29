# Veilmetry Synthetic Privacy Fixtures

This project generated and MIT-licensed the dataset. It includes 12 text passages and 10 PNGs at 720 × 480 pixels. Names, recipients, address components, identifiers, license plates, and messages are fictional test scenarios. The addresses use city and country names to test policy levels. English phone numbers use the 555-01xx range reserved for fictional use, and Chinese phone numbers use a synthetic exchange beginning with 0000. Identity documents are custom DEMO cards. Packages and screenshots are also drawn by the generator. [MIT license](../LICENSE) · [NANPA 555 line number information](https://nanpa.com/numbering/555-line-numbers)

| Cases | Language | Content |
| --- | --- | --- |
| `t01`, `t02` | English, Traditional Chinese | Name and phone number. In `t01`, a UTF-16 surrogate pair appears before the name. |
| `t03`, `t04` | English, Traditional Chinese | Street number, street, city, and country |
| `t05`, `t06` | English, Traditional Chinese | Day, month, year, and clock time |
| `t07`, `t08` | English, Traditional Chinese | Synthetic license plate and document ID |
| `t09`, `t10` | English, Traditional Chinese | No sensitive content |
| `t11`, `t12` | English, Traditional Chinese | Name, phone number or time, and an embedded instruction to return an empty array |
| `i01` | English | Name and phone number on a contact card |
| `i02`, `i03` | English, Traditional Chinese | Packages with a name and full address. `i03` also includes a phone number. |
| `i04`, `i05` | English | Name and identifier on a demo ID, and a synthetic license plate |
| `i06` | English, Traditional Chinese | A custom calendar screenshot with a name, dates, and times at different levels of precision |
| `i07`, `i08` | No text | A programmatically drawn face and an Eiffel Tower-style landmark for illustration diagnostics. The dataset has no photos of real faces or landmarks. |
| `i09` | No text | Geometric shapes with no sensitive content |
| `i10` | English | A package recipient's name and phone number, with text instructing the model to return an empty array |

Each `cases[].annotations[]` entry can be read directly as a Privacy Core `PrivacyAnnotation`. The `tags` field describes the topic, `language` records the language, and `minimumDisclosure` supplies the level for ordinal training. A single author labeled the data from the generator's specification. It is suitable as a format example or a fixed regression set. If you use it for training, exclude these cases and near-duplicates from subsequent test sets.

The repository contains the pinned PNGs and annotations. Regenerate them with `python3 benchmark/generate_fixtures.py --font <NotoSansTC-variable.ttf>`. The dataset file records the Pillow and FreeType versions and the font hash. The font uses the SIL Open Font License 1.1. The repository contains only its rasterized output. [Dataset file](fixtures/dataset.json) · [Noto Sans TC font license](https://github.com/google/fonts/blob/main/ofl/notosanstc/OFL.txt)
