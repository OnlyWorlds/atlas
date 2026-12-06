/**
 * keel's link refusal (`invalid_link`) names the refused link: Atlas reads it to send the linked peer to the
 * deletes review. keel is changing how it says so (one answer for a link that is missing and one not the
 * caller's to link): `target_type` and `target_id` beside `param`, and the sentence's tail after the id in
 * new words. Atlas reads the two keys first, and the sentence's head up to the id when they are absent, so
 * neither change loses the review.
 */
import { describe, it, expect } from 'vitest';
import { OwV2Error } from '../../src/sync/ow-v2-client-adapter';
import { parseInvalidLinkError, parseInvalidLinkItem } from '../../src/sync/sync-engine';

const ZONE = '0192a000-0000-7000-8000-0000000000aa';
const OLD = `zone references Zone '${ZONE}' which does not exist.`;
const NEW = `zone references Zone '${ZONE}': no such element in this world, or none you may link to.`;
const NEW_BULK = `zone references Zone '${ZONE}': no such element in this world or among the batch's surviving items, or none you may link to.`;
const want = { field: 'zone', refType: 'zone', refId: ZONE };

const refusal = (message: string, extra: Record<string, unknown> = {}) =>
  new OwV2Error(400, { type: 'invalid_request', code: 'invalid_link', param: 'zone', message, ...extra }, '');

describe('a link refusal names its link', () => {
  it('the sentence as keel says it today', () => {
    expect(parseInvalidLinkError(refusal(OLD))).toEqual(want);
  });

  it("the sentence with keel's new tail, no keys beside it", () => {
    expect(parseInvalidLinkError(refusal(NEW))).toEqual(want);
    expect(parseInvalidLinkItem({ code: 'invalid_link', message: NEW_BULK, param: 'zone' })).toEqual(want);
  });

  it('target_type and target_id, read first, whatever the sentence says', () => {
    const e = refusal('That link cannot be made.', { target_type: 'zone', target_id: ZONE });
    expect(e.targetType).toBe('zone');
    expect(e.targetId).toBe(ZONE);
    expect(parseInvalidLinkError(e)).toEqual(want);
    expect(parseInvalidLinkItem({ code: 'invalid_link', message: 'That link cannot be made.', param: 'zone', targetType: 'zone', targetId: ZONE })).toEqual(want);
  });

  it('another code is never read as a link refusal', () => {
    const e = new OwV2Error(400, { code: 'invalid_request', param: 'zone', message: NEW, target_type: 'zone', target_id: ZONE }, '');
    expect(parseInvalidLinkError(e)).toBeNull();
    expect(parseInvalidLinkItem({ code: 'invalid_request', message: NEW, param: 'zone', targetType: 'zone', targetId: ZONE })).toBeNull();
  });
});
