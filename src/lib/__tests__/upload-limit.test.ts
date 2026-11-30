import { describe, expect, it } from 'vitest';
import {
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_LABEL,
  sendUpload,
  tooLargeMessage,
  totalTooLarge,
} from '@/lib/upload-limit';

describe('upload limit', () => {
  it('stays under the 4.5 MB request body Vercel accepts, and above the largest file ever stored', () => {
    expect(MAX_UPLOAD_BYTES).toBeLessThan(4_500_000);
    expect(MAX_UPLOAD_BYTES).toBeGreaterThanOrEqual(4_378_167);
    expect(MAX_UPLOAD_LABEL).toBe('4.4 MB');
  });

  it('counts the total when several files share one request', () => {
    expect(totalTooLarge([{ size: 2_000_000 }, { size: 2_000_000 }])).toBe(false);
    expect(totalTooLarge([{ size: 3_000_000 }, { size: 2_000_000 }])).toBe(true);
  });

  it('names the file and the limit', () => {
    expect(tooLargeMessage('CR.pdf')).toMatch(/^CR\.pdf is larger than 4\.4 MB/);
  });

  it('turns a thrown call into an error result instead of crashing the page', async () => {
    const res = await sendUpload(() => Promise.reject(new TypeError('Failed to fetch')), 'CR.pdf');
    expect(res).toEqual({ success: false, error: expect.stringContaining('CR.pdf could not be sent') });
  });

  it('passes a normal result straight through', async () => {
    const ok = { success: true as const, id: 7 };
    expect(await sendUpload(() => Promise.resolve(ok), 'a.pdf')).toBe(ok);
  });
});
