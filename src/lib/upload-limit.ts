/**
 * The largest upload that can actually reach the server, for every tool.
 *
 * The app runs on Vercel, which refuses any request body over 4.5 MB before our code sees it,
 * whatever `serverActions.bodySizeLimit` says, and Vercel does not let that limit be raised. Tools
 * promised 10 or 15 MB; a bigger file passed every check of ours, then the call itself threw and
 * the page went to "This page couldn't load" (ProcureGuard ADH-000219, a scanned CR, Nov 2026).
 *
 * 4.4 MB leaves room for the form's other fields. Checked against every tool's stored files on
 * 30 Nov 2026: the largest ever saved was 4.38 MB (ProcureGuard), so nothing that ever worked is
 * refused now. Where one request carries several files, the cap applies to their total.
 *
 * Plain module, safe on both sides.
 */
export const MAX_UPLOAD_BYTES = 4_400_000;
export const MAX_UPLOAD_LABEL = '4.4 MB';

/** What to tell someone whose file is over the cap. */
export function tooLargeMessage(fileName?: string): string {
  return `${fileName ? `${fileName} is` : 'That file is'} larger than ${MAX_UPLOAD_LABEL}. Compress it (or split a PDF into parts) and try again.`;
}

/** For a request that carries several files at once: their combined size is what counts. */
export function totalTooLarge(files: { size: number }[]): boolean {
  return files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES;
}

export function totalTooLargeMessage(): string {
  return `The attachments together are larger than ${MAX_UPLOAD_LABEL}, the most one upload can carry. Compress them or attach fewer.`;
}

/**
 * Calls an upload action and always comes back with a result, never a throw.
 *
 * The actions catch their own errors, but a request refused before it reaches the action (the
 * 4.5 MB limit, a dropped connection, a redeploy mid-session) makes the call itself throw, and
 * thrown inside a transition that takes the whole page down and loses what the user typed.
 */
export async function sendUpload<T>(
  call: () => Promise<T>,
  fileName: string,
): Promise<T | { success: false; error: string }> {
  try {
    return await call();
  } catch {
    return {
      success: false,
      error: `${fileName} could not be sent. Files must be ${MAX_UPLOAD_LABEL} or smaller; compress it (or split a PDF into parts) and try again.`,
    };
  }
}
