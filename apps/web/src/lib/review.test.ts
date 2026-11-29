import { localize } from './i18n';
import { describe, expect, it } from 'vitest';
import { createMaskPlan, sanitize, type ImageInput, type PrivacyAnnotation, type PrivacyPolicy, type TextInput, type TextSpan } from '@veilmetry/privacy-core';
import { annotationsForPlan, buildReviewRegions, mergeVerifiedFindings, setReviewOverride } from './review';

const source: TextInput = { kind: 'text', text: 'abcdefghij' };
const span = (start: number, end: number): TextSpan => ({ kind: 'text', start, end });
const annotations: readonly PrivacyAnnotation[] = [
  { id: 'identity', region: span(0, 5), minimumDisclosure: { identity: 2 } },
  { id: 'location', region: span(2, 4), minimumDisclosure: { location: 3 } },
];
const policy: PrivacyPolicy = { identity: 4, location: 4, time: 0 };

const i18n = localize(() => 'zh-hant');

describe('workspace review', () => {
  it('keeps an overlapping annotation protected when the user moves a different proposal', () => {
    const override = { id: 'annotation:identity', region: span(6, 9), mode: 'force-protect' } as const;
    const corrected = annotationsForPlan(annotations, [override]);
    const plan = createMaskPlan(source, corrected, policy, [override]);

    expect(plan.regions).toEqual([span(2, 4), span(6, 9)]);
    expect(sanitize(source, plan).text).toBe('ab█ef█j');
    const reviewed = buildReviewRegions(i18n, source, annotations, [override], plan);
    expect(reviewed[0]).toMatchObject({ region: span(6, 9), annotation: annotations[0], origin: 'override', masked: true });
  });

  it('preserves last-edit precedence and source annotations when updating a local override', () => {
    const hide = { id: 'manual-hide', region: span(0, 8), mode: 'force-protect' } as const;
    const reveal = { id: 'annotation:identity', region: span(0, 5), mode: 'force-reveal' } as const;
    const overrides = setReviewOverride([reveal, hide], reveal);
    expect(overrides.map(({ id }) => id)).toEqual([hide.id, reveal.id]);
    expect(annotationsForPlan(annotations, overrides)).toEqual(annotations);
    expect(createMaskPlan(source, annotations, policy, overrides).regions).toEqual([span(5, 8)]);
  });

  it('does not loosen previous recommendations on an incomplete model rerun', () => {
    const updated = mergeVerifiedFindings(annotations, [
      { id: 'identity', region: span(0, 5), minimumDisclosure: { identity: 4, location: 1 } },
      { id: 'time', region: span(8, 10), minimumDisclosure: { time: 2 } },
    ]);
    expect(updated).toEqual([
      { id: 'identity', region: span(0, 5), minimumDisclosure: { identity: 2, location: 1 } },
      annotations[1],
      { id: 'time', region: span(8, 10), minimumDisclosure: { time: 2 } },
    ]);
  });

  it('reports the exact masked state of a tilted region, including a revealed pixel inside it', () => {
    const image: ImageInput = { kind: 'image', width: 12, height: 12, rgba: new Uint8ClampedArray(12 * 12 * 4) };
    const diagonal: PrivacyAnnotation = {
      id: 'rotated-name', minimumDisclosure: { identity: 2 },
      region: { kind: 'image-quad', points: [{ x: 6, y: 1 }, { x: 10, y: 6 }, { x: 6, y: 10 }, { x: 1, y: 6 }] },
    };
    const boxOutsideTheQuad = {
      id: 'corner', mode: 'force-protect', region: { kind: 'image', x: 1, y: 1, width: 1, height: 1 },
    } as const;
    const outside = createMaskPlan(image, [diagonal], { ...policy, identity: 0 }, [boxOutsideTheQuad]);
    expect(buildReviewRegions(i18n, image, [diagonal], [boxOutsideTheQuad], outside)[0])
      .toMatchObject({ label: '身分', masked: false, maskState: 'revealed' });

    const full = createMaskPlan(image, [diagonal], policy);
    expect(buildReviewRegions(i18n, image, [diagonal], [], full)[0]).toMatchObject({ masked: true, maskState: 'masked' });

    const revealCenter = {
      id: 'center', mode: 'force-reveal', region: { kind: 'image', x: 6, y: 6, width: 1, height: 1 },
    } as const;
    const partial = createMaskPlan(image, [diagonal], policy, [revealCenter]);
    expect(buildReviewRegions(i18n, image, [diagonal], [revealCenter], partial)[0]).toMatchObject({ masked: true, maskState: 'partial' });
  });
});
