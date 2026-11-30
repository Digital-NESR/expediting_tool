import { uploadProcureGuardDocument } from '@/app/actions/procure-guard/documents';
import { sendUpload } from '@/lib/upload-limit';

/** Sends one ProcureGuard attachment; a refused request becomes an error, never a throw. */
export function sendProcureGuardUpload(fd: FormData, fileName: string) {
  return sendUpload(() => uploadProcureGuardDocument(fd), fileName);
}
