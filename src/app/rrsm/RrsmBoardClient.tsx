'use client';

/* ─────────────────────────────────────────────────────────────
   RRSM · the monthly cycle, from either side.

   One component behind two pages (/rrsm/validation and
   /rrsm/purchasing), because they are the same rows: Ops confirm
   what was used, the buyer puts it on a PO, and a line moves
   between them. Both pages show every line with its stage, so the
   handover stays visible from either side — the thing the Kuwait
   workbooks lose by being two separate sheets.

   What Ops may touch and what a buyer may touch do not overlap.
   Ops own on-hire, days, quantity and a note; the buyer owns the
   PR and PO numbers, the SAP status and the invoice. Nobody
   edits the rate here: it comes from the register.
   ───────────────────────────────────────────────────────────── */

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { groupByEntity, hasEntities, type BoardGrouping } from '@/lib/rrsm/board-groups';
import {
  AlertTriangle,
  Check,
  Download,
  FileText,
  Loader2,
  Send,
  Undo2,
  UserRound,
} from 'lucide-react';
import { PickerPortal, usePickerAnchor } from '@/app/admin/_components/EmployeePicker';
import {
  closeValidatedLines,
  confirmLinePr,
  moveRrsmLine,
  openRrsmCycle,
  saveBuyerRefs,
  saveOpsLine,
  sendLinesToOps,
  decideSupplierChange,
  type BoardLine,
  type RrsmBoard,
} from '@/app/actions/rrsm/cycle';
import RrsmShell, {
  RrsmEmpty as Empty,
  RrsmNoCountry,
  RrsmNotYourRole,
} from './components/RrsmShell';
import {
  LINE_PR_STAGE_LABEL,
  PO_RELEASE_LABEL,
  PR_RELEASE_LABEL,
  RECEIPT_LABEL,
  lineSap,
  prNeedsCheck,
  summarisePos,
  type LineSap,
  type SapPo,
  type SapStatus,
} from '@/lib/rrsm/sap';
import PrLinkDialog from './PrLinkDialog';
import {
  DOC_FIELD,
  DOC_KINDS,
  DOC_LABEL,
  type DocKind,
  type DocRequirements,
} from '@/lib/rrsm/submission';
import { nextActions, type NextAction } from '@/lib/rrsm/next-step';
import {
  ERP_STATUS_LABEL,
  STAGE_LABEL,
  compareToPrevious,
  lineValue,
  movesFor,
  periodLabel,
  type CycleStage,
  type ErpStatus,
} from '@/lib/rrsm/cycle';

const BRAND = '#307c4c';

export type BoardView = 'ops' | 'buyer';
type View = BoardView;

const TITLE: Record<View, string> = { ops: 'Ops validation', buyer: 'PR & PO' };

const STAGE_TONE: Record<CycleStage, string> = {
  awaiting_supplier: 'bg-slate-100 text-slate-600',
  submitted: 'bg-amber-50 text-amber-700',
  validated: 'bg-[#e6f1ea] text-[#1d4f31]',
  returned: 'bg-red-50 text-red-700',
  closed: 'bg-slate-900 text-white',
};

/** What the PR & PO page can narrow itself to, by where each line is between PR and service entry. */
type SapFilter =
  | 'all'
  | 'pr_check'
  | 'supplier_change'
  | 'no_pr'
  | 'pr_waiting'
  | 'under_release'
  | 'no_entry'
  | 'not_in_sap'
  /* Reached from the next-step banner only, not drawn as chips. */
  | 'returned'
  | 'to_send';

const SAP_FILTERS: [SapFilter, string][] = [
  ['all', 'All lines'],
  ['pr_check', 'Auto-linked PRs to check'],
  ['no_pr', 'No PR found'],
  ['supplier_change', 'Supplier changes to review'],
  ['pr_waiting', 'PR, no PO yet'],
  ['under_release', 'PO under release'],
  ['no_entry', 'Released, no service entry yet'],
  ['not_in_sap', 'PO not in SAP'],
];

/**
 * The month's PR matching at a glance, for the buyer at the start of the cycle: how many lines
 * RRSM linked to a PR for certain, how many it linked but is not sure of, and how many it could
 * not match at all. Each count opens those lines.
 */
function PrReview({
  lines,
  filter,
  onFilter,
  onConfirmAll,
  busy,
}: {
  lines: BoardLine[];
  filter: SapFilter;
  onFilter: (f: SapFilter) => void;
  onConfirmAll: () => void;
  busy: boolean;
}) {
  const sure = lines.filter((l) => l.prAuto === 'exact').length;
  const check = lines.filter((l) => prNeedsCheck(l.prAuto)).length;
  const none = lines.filter((l) => !l.prNumber).length;
  const byBuyer = lines.filter((l) => l.prNumber && !l.prAuto).length;
  const tile = (f: SapFilter | null, n: number, label: string, hint: string, tone: string) => (
    <button
      type="button"
      disabled={!f || !n}
      onClick={() => f && onFilter(filter === f ? 'all' : f)}
      aria-pressed={f !== null && filter === f}
      className={`flex-1 rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-default ${
        f && filter === f ? 'border-[#307c4c] ring-1 ring-[#307c4c]' : 'border-slate-200'
      } ${f && n ? 'hover:border-[#307c4c]/50' : ''}`}
    >
      <span className={`block text-[20px] font-bold leading-tight ${n ? tone : 'text-slate-300'}`}>
        {n}
      </span>
      <span className="block text-[12px] font-semibold text-slate-700">{label}</span>
      <span className="block text-[11px] leading-snug text-slate-500">{hint}</span>
    </button>
  );
  return (
    <section className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[13.5px] font-semibold text-slate-800">PR matching this month</h2>
        {check > 0 && (
          <button
            type="button"
            onClick={onConfirmAll}
            disabled={busy}
            className="text-[12px] font-semibold text-[#1d4f31] hover:underline disabled:opacity-50"
          >
            {busy ? 'Confirming…' : `Confirm all ${check} to check`}
          </button>
        )}
      </div>
      <p className="mt-0.5 text-[11.5px] text-slate-500">
        RRSM links a line to its PR once SAP has a PO from that supplier. Check the uncertain ones
        and link the rest by hand.
      </p>
      <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
        {tile(null, sure, 'Matched', 'One PR worth exactly the line', 'text-[#1d4f31]')}
        {tile('pr_check', check, 'To check', 'Linked, but not certain', 'text-amber-600')}
        {tile('no_pr', none, 'No PR found', 'Nothing in SAP to match yet', 'text-red-600')}
        {tile(null, byBuyer, 'Linked by a buyer', 'Or confirmed', 'text-slate-700')}
      </div>
    </section>
  );
}

/** The PO whose status a line shows: the least advanced of its POs, so nothing waiting hides. */
function primaryPo(pos: string[], sap: SapStatus): SapPo | undefined {
  const found = pos.map((p) => sap.pos[p]).filter((p): p is SapPo => Boolean(p));
  const rank = (p: SapPo) =>
    p.release === 'draft'
      ? 0
      : p.release === 'under_release'
        ? 1
        : p.release === 'released'
          ? 2
          : 3;
  return found.sort((a, b) => rank(a) - rank(b))[0];
}

function sapFilterMatches(filter: SapFilter, line: BoardLine, sap: SapStatus): boolean {
  if (filter === 'all') return true;
  const ls = lineSap(line, sap);
  if (filter === 'supplier_change') return line.changeStatus === 'pending';
  if (filter === 'returned') return line.stage === 'returned' && line.returnedTo === 'buyer';
  if (filter === 'to_send')
    return line.stage === 'submitted' && !line.opsSentAt && line.changeStatus !== 'pending';
  if (filter === 'pr_check') return prNeedsCheck(line.prAuto);
  if (filter === 'no_pr') return ls.stage === 'no_pr';
  if (filter === 'pr_waiting') return ls.stage !== 'no_pr' && ls.stage !== 'po';
  const po = primaryPo(ls.pos, sap);
  /* A line with no PO yet is not "missing from SAP"; it just has nothing to look up. */
  if (filter === 'not_in_sap') return ls.stage === 'po' && !po;
  if (filter === 'under_release') return po?.release === 'under_release' || po?.release === 'draft';
  return (
    po?.release === 'released' &&
    (po.receipt === 'no_service_entry' || po.receipt === 'not_received')
  );
}

export default function RrsmBoardClient({ board, view }: { board: RrsmBoard; view: View }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [sapFilter, setSapFilter] = useState<SapFilter>('all');
  /* PR & PO only: one card per supplier, or per entity (Kuwait raises PRs entity by entity). */
  const [grouping, setGrouping] = useState<BoardGrouping>('supplier');
  const [notice, setNotice] = useState('');
  /* Lines the buyer has ticked to send to an Ops validator. */
  const [ticked, setTicked] = useState<Set<number>>(new Set());

  const money = useMemo(
    () =>
      new Intl.NumberFormat('en-GB', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    [],
  );

  const lines = useMemo(() => board.suppliers.flatMap((s) => s.lines), [board.suppliers]);
  const total = useMemo(() => lines.reduce((n, l) => n + lineValue(l.qty, l.rate), 0), [lines]);
  const readyToClose = useMemo(
    () => lines.filter((l) => l.stage === 'validated' && l.poNumber).length,
    [lines],
  );

  const sapCounts = useMemo(
    () =>
      summarisePos(
        lines.map((l) => l.poNumber),
        board.sap,
      ),
    [lines, board.sap],
  );
  const filterCount = useMemo(() => {
    const n: Record<SapFilter, number> = {
      all: lines.length,
      pr_check: 0,
      supplier_change: 0,
      no_pr: 0,
      pr_waiting: 0,
      under_release: 0,
      not_in_sap: 0,
      no_entry: 0,
      returned: 0,
      to_send: 0,
    };
    for (const l of lines)
      for (const [f] of SAP_FILTERS) if (f !== 'all' && sapFilterMatches(f, l, board.sap)) n[f]++;
    return n;
  }, [lines, board.sap]);
  const shownSuppliers = useMemo(
    () =>
      view === 'buyer' && sapFilter !== 'all'
        ? board.suppliers
            .map((s) => ({
              ...s,
              lines: s.lines.filter((l) => sapFilterMatches(sapFilter, l, board.sap)),
            }))
            .filter((s) => s.lines.length)
        : board.suppliers,
    [board.suppliers, board.sap, sapFilter, view],
  );
  const canGroupByEntity = view === 'buyer' && hasEntities(board.suppliers);
  const byEntity = canGroupByEntity && grouping === 'entity';
  const entityGroups = useMemo(
    () => (byEntity ? groupByEntity(shownSuppliers) : []),
    [byEntity, shownSuppliers],
  );

  function refresh() {
    startTransition(() => router.refresh());
  }

  /* Sending to Ops is the buyer's, on PR & PO, in a country that runs the Ops step. */
  const sendsToOps = view === 'buyer' && board.canBuy && Boolean(board.country?.opsValidation);

  type ShownSupplier = (typeof shownSuppliers)[number];
  /* One line of the table, the same in either layout. Siblings (other open lines a PR link can
     be applied to) stay the supplier's own, whichever card the line is drawn in. */
  const renderRow = (l: BoardLine, s: ShownSupplier) => (
    <Row
      /* Keyed on the references too, so a row redraws its inputs after a PR
         is linked or SAP fills a PO, rather than keeping the old ones. */
      key={`${l.id}:${l.prNumber}:${l.poNumber}`}
      line={l}
      view={view}
      money={money}
      /* Each page offers only its own side's edits and moves. Somebody who
         holds both roles switches page to do the other half, which keeps
         "who changed this" answerable from the page they were on. */
      /* As Ops, only a line sent to this person (an admin, any line). */
      canValidate={
        view === 'ops' &&
        (board.isAdmin ||
          (Boolean(l.opsSentAt) && l.opsValidator?.email.toLowerCase() === board.viewerEmail))
      }
      tick={
        sendsToOps && sendable(l)
          ? {
              on: ticked.has(l.id),
              toggle: () =>
                setTicked((prev) => {
                  const next = new Set(prev);
                  if (next.has(l.id)) next.delete(l.id);
                  else next.add(l.id);
                  return next;
                }),
            }
          : sendsToOps
            ? 'none'
            : null
      }
      showOps={Boolean(board.country!.opsValidation)}
      canBuy={view === 'buyer' && board.canBuy}
      busy={busy}
      onRun={run}
      sap={board.sap}
      siblings={s.lines
        .filter((o) => o.id !== l.id && !o.prNumber && o.stage !== 'closed')
        .map((o) => o.id)}
      supplierName={s.name}
      showSupplier={byEntity}
    />
  );

  const tableHead = (
    <thead>
      <tr className="text-[10.5px] uppercase tracking-wider text-slate-400">
        {sendsToOps && <th className="w-8 py-2 pl-4" aria-label="Send to Ops" />}
        <th className="px-4 py-2 text-left font-semibold">Asset / service</th>
        {view === 'ops' ? (
          <>
            <th className="px-2 py-2 text-left font-semibold">On hire</th>
            <th className="px-2 py-2 text-right font-semibold">Days</th>
            <th className="px-2 py-2 text-right font-semibold">Qty</th>
            <th className="px-2 py-2 text-right font-semibold">Rate</th>
            <th className="px-2 py-2 text-right font-semibold">Total</th>
            <th className="px-2 py-2 text-right font-semibold">vs last month</th>
          </>
        ) : (
          <>
            <th className="px-2 py-2 text-right font-semibold">Total</th>
            <th className="px-2 py-2 text-left font-semibold">PR</th>
            <th className="px-2 py-2 text-left font-semibold">PO</th>
            <th className="px-2 py-2 text-left font-semibold">SAP status</th>
            <th className="px-2 py-2 text-left font-semibold">GR no.</th>
          </>
        )}
        <th className="px-4 py-2 text-right font-semibold">Stage</th>
      </tr>
    </thead>
  );

  async function sendToOps(input: {
    lineIds?: number[];
    validator?: { email: string; name: string };
    usual?: boolean;
  }) {
    if (!board.cycle) return;
    setBusy('send-ops');
    setError('');
    setNotice('');
    const r = await sendLinesToOps({ cycleId: board.cycle.id, ...input });
    if (!r.success) setError(r.error ?? 'That did not work.');
    else {
      setTicked(new Set());
      setNotice(
        `Sent ${r.sent} line${r.sent === 1 ? '' : 's'} to Ops.` +
          (r.mailError ? ` The email did not go out: ${r.mailError}` : ''),
      );
      refresh();
    }
    setBusy(null);
  }

  async function run(key: string, fn: () => Promise<{ success: boolean; error?: string }>) {
    setBusy(key);
    setError('');
    const r = await fn();
    if (!r.success) setError(r.error ?? 'That did not work.');
    else refresh();
    setBusy(null);
  }

  const title = TITLE[view];

  /* ── nothing to show ─────────────────────────────────────── */

  if (!board.country) {
    return (
      <RrsmShell scope={board} title={title}>
        <RrsmNoCountry />
      </RrsmShell>
    );
  }

  /* The sidebar hides a page the reader's role does not cover, but a typed or shared URL still
     arrives here. The actions refuse the writes regardless; this says why before anyone tries. */
  if (view === 'ops' ? !board.canValidate : !board.canBuy) {
    return (
      <RrsmShell scope={board} title={title}>
        <RrsmNotYourRole what={view === 'ops' ? 'Ops validation' : 'Raising PRs and POs'} />
      </RrsmShell>
    );
  }

  if (view === 'ops' && !board.country.opsValidation) {
    return (
      <RrsmShell scope={board} title={title}>
        <Empty
          title={`${board.country.name} does not run Ops validation`}
          body="Lines go from the supplier (or straight from the register) to PR & PO in this country. An RRSM admin can switch Ops validation on in Admin → RRSM."
        />
      </RrsmShell>
    );
  }

  /* Buyers open the month; Ops validators are picked per line and only see what is sent. */
  const canOpen = board.canBuy;

  const subtitle = board.cycle ? (
    <>
      {periodLabel(new Date(board.cycle.period + 'T00:00:00Z'))} cycle · {board.cycle.opensOn} to{' '}
      {board.cycle.closesOn} · {lines.length} lines ·{' '}
      <b className="font-semibold text-white">
        {money.format(total)} {board.country.currency}
      </b>
    </>
  ) : (
    'No cycle is open for this country yet.'
  );

  /* Every supplier document on this cycle as one ZIP, a folder per supplier (same download as on
     Supplier validation). Buyers only. */
  const docCount = board.suppliers.reduce((n, s) => n + s.documents.length, 0);
  const downloadAll =
    view === 'buyer' && board.cycle ? (
      docCount > 0 ? (
        <a
          href={`/api/rrsm/cycles/${board.cycle.id}/documents`}
          download
          title="Every document suppliers uploaded this cycle, a folder per supplier"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/40 px-3.5 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-white/10"
        >
          <Download className="h-4 w-4" />
          Download all documents ({docCount})
        </a>
      ) : (
        <span
          title="No supplier has uploaded a document on this cycle yet."
          className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-white/25 px-3.5 py-2 text-[13px] font-semibold text-white/50"
        >
          <Download className="h-4 w-4" />
          Download all documents
        </span>
      )
    ) : null;

  const closeAll =
    view === 'buyer' && board.cycle ? (
      <button
        onClick={() => void run('close', () => closeValidatedLines(board.cycle!.id))}
        disabled={!readyToClose || busy === 'close'}
        className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-[13px] font-semibold text-[#1d4f31] shadow-sm transition-opacity hover:bg-white/90 disabled:opacity-50"
        title={
          readyToClose ? undefined : 'A validated line needs a PO number before it can be closed'
        }
      >
        {busy === 'close' ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Check className="h-4 w-4" />
        )}
        Close all ready · {readyToClose}
      </button>
    ) : null;

  const actions =
    downloadAll || closeAll ? (
      <div className="flex flex-wrap items-center gap-2">
        {downloadAll}
        {closeAll}
      </div>
    ) : undefined;

  return (
    <RrsmShell scope={board} title={title} subtitle={subtitle} actions={actions}>
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2 rounded-lg border border-[#cfe3d6] bg-[#f1f8f4] px-3.5 py-2.5 text-[13px] text-[#1d4f31]">
          <Check className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* ── no cycle yet ────────────────────────────────────── */}
      {!board.cycle ? (
        <Empty
          title={`Nothing open for ${board.country.name}`}
          body={
            canOpen
              ? 'Opening a cycle copies every asset still on hire from last month, with today’s rates and the quantity confirmed last time.'
              : 'A buyer opens the cycle. Lines appear here once a buyer sends them to you.'
          }
          action={
            canOpen ? (
              <button
                onClick={() =>
                  void run('open', () => openRrsmCycle(board.country!.code, board.suggestedPeriod))
                }
                disabled={busy === 'open'}
                className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-[13.5px] font-semibold text-white disabled:opacity-50"
                style={{ background: BRAND }}
              >
                {busy === 'open' && <Loader2 className="h-4 w-4 animate-spin" />}
                Open {periodLabel(new Date(board.suggestedPeriod + 'T00:00:00Z'))}
              </button>
            ) : null
          }
        />
      ) : (
        <>
          {/* ── what to do next: the one action that moves the month on ── */}
          {view === 'buyer' && board.canBuy && lines.length > 0 && (
            <NextStepBanner
              actions={nextActions(lines, {
                supplier: board.country.supplierValidation,
                ops: board.country.opsValidation,
              })}
              busy={busy}
              filter={sapFilter}
              onClearFilter={() => setSapFilter('all')}
              suppliersHref={`/rrsm/suppliers?country=${encodeURIComponent(board.country.code)}`}
              onDo={(a) => {
                if (a.do.kind === 'sendUsual') void sendToOps({ usual: true });
                else if (a.do.kind === 'close' && board.cycle)
                  void run('close', () => closeValidatedLines(board.cycle!.id));
                else if (a.do.kind === 'filter') {
                  setSapFilter(a.do.filter);
                  document
                    .getElementById('rrsm-lines')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              }}
            />
          )}

          {sendsToOps && lines.length > 0 && (
            <OpsSendPanel
              lines={lines}
              ticked={ticked}
              busy={busy === 'send-ops'}
              onTickAll={(ids) => setTicked(new Set(ids))}
              onClear={() => setTicked(new Set())}
              onSend={(validator) => void sendToOps({ lineIds: [...ticked], validator })}
              onSendUsual={() => void sendToOps({ usual: true })}
            />
          )}

          {view === 'ops' && !board.isAdmin && lines.length > 0 && (
            <p className="text-[12.5px] text-slate-500">
              These are the lines a buyer sent you. Confirm what was used, then Validate each one or
              Return it to the buyer with the reason. Supplier documents are beside each
              supplier&apos;s name.
            </p>
          )}

          {/* ── this month's PR matching: what RRSM linked, what to check, what it could not ── */}
          {view === 'buyer' && lines.length > 0 && board.sap.ok && (
            <PrReview
              lines={lines}
              filter={sapFilter}
              onFilter={setSapFilter}
              busy={busy === 'confirm-all'}
              onConfirmAll={() => {
                const ids = lines.filter((l) => prNeedsCheck(l.prAuto)).map((l) => l.id);
                if (
                  ids.length &&
                  window.confirm(
                    `Confirm all ${ids.length} automatically linked PRs as checked? Do this only after looking at them.`,
                  )
                )
                  void run('confirm-all', () => confirmLinePr(ids));
              }}
            />
          )}

          {/* ── SAP, live: what the buyer used to type by hand ── */}
          {view === 'buyer' && lines.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-[13.5px] font-semibold text-slate-800">
                  SAP status, live from Materials DB
                </h2>
                {board.sap.loadedAt && (
                  <span className="text-[11.5px] text-slate-400">
                    SAP data as of {board.sap.loadedAt.replace('T', ' ')} UTC
                  </span>
                )}
              </div>
              {board.sap.ok ? (
                <>
                  <p className="mt-1 text-[12.5px] text-slate-600">
                    {sapCounts.total} POs · {sapCounts.released} released · {sapCounts.underRelease}{' '}
                    under release · {sapCounts.notInSap} not found in SAP ·{' '}
                    {sapCounts.serviceEntered} with a service entry or GRN
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-slate-400">
                    Link each line to its PR. The PO number, its approval and the service entry then
                    fill in from SAP as they happen.
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {SAP_FILTERS.map(([f, label]) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setSapFilter(f)}
                        aria-pressed={sapFilter === f}
                        className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                          sapFilter === f
                            ? 'border-[#307c4c] bg-[#307c4c] text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-[#307c4c]/40'
                        }`}
                      >
                        {label} <span className="opacity-70">{filterCount[f]}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="mt-1 text-[12.5px] text-amber-700">
                  SAP status is unavailable right now (Materials DB could not be read). The PR and
                  PO numbers below are as recorded.
                </p>
              )}
            </section>
          )}

          {canGroupByEntity && lines.length > 0 && (
            <div className="flex items-center gap-2 text-[12.5px] text-slate-500">
              Group by
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                {(['supplier', 'entity'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGrouping(g)}
                    aria-pressed={grouping === g}
                    className={`rounded-md px-3 py-1 font-medium transition-colors ${
                      grouping === g
                        ? 'bg-[#307c4c] text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {g === 'supplier' ? 'Supplier' : 'Entity'}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ── the lines, grouped by entity ────────────────── */}
          {byEntity && (
            <div id="rrsm-lines" className="scroll-mt-24 space-y-5">
              {entityGroups.map((g) => (
                <section
                  key={g.entity}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
                >
                  <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
                    <h2 className="text-[13.5px] font-semibold text-slate-800">{g.entity}</h2>
                    <span className="text-[11.5px] text-slate-400">
                      {g.lines.length} {g.lines.length === 1 ? 'line' : 'lines'} ·{' '}
                      {plural(new Set(g.lines.map((x) => x.supplier.code)).size, 'supplier')}
                    </span>
                    <span className="flex-1" />
                    <span className="text-[12.5px] text-slate-500">
                      {money.format(
                        g.lines.reduce((n, x) => n + lineValue(x.line.qty, x.line.rate), 0),
                      )}{' '}
                      {board.country!.currency}
                    </span>
                  </header>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[56rem] text-[13px]">
                      {tableHead}
                      <tbody>{g.lines.map((x) => renderRow(x.line, x.supplier))}</tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* ── the lines, grouped by supplier ──────────────── */}
          {!byEntity && (
            <div id="rrsm-lines" className="scroll-mt-24 space-y-5">
              {shownSuppliers.map((s) => (
                <section
                  key={s.code}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
                >
                  <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
                    <h2 className="text-[13.5px] font-semibold text-slate-800">{s.name}</h2>
                    <SupplierDocs supplier={s} />
                    <span className="font-mono text-[11px] text-slate-400">{s.code}</span>
                    {s.paymentTerms && (
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10.5px] text-slate-500">
                        {s.paymentTerms}
                      </span>
                    )}
                    <span className="flex-1" />
                    <span className="text-[12.5px] text-slate-500">
                      {money.format(s.lines.reduce((n, l) => n + lineValue(l.qty, l.rate), 0))}{' '}
                      {board.country!.currency}
                    </span>
                  </header>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[56rem] text-[13px]">
                      {tableHead}
                      <tbody>{s.lines.map((l) => renderRow(l, s))}</tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          )}

          {board.suppliers.length > 0 && !shownSuppliers.length && (
            <Empty title="No lines match" body="Nothing in this cycle is in that SAP state." />
          )}

          {!board.suppliers.length && (
            <Empty
              title="The cycle is open and empty"
              body="Nothing was carried forward, which means the register has no active service lines for this country yet."
            />
          )}
        </>
      )}

      {pending && (
        <div className="pointer-events-none fixed bottom-5 right-5 inline-flex items-center gap-2 rounded-full bg-slate-900/90 px-3.5 py-2 text-[12.5px] font-medium text-white">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Refreshing
        </div>
      )}
    </RrsmShell>
  );
}

/* ─── one line ───────────────────────────────────────────────────────────────────────────── */

function Row({
  line,
  view,
  money,
  canValidate,
  canBuy,
  busy,
  onRun,
  sap,
  siblings,
  supplierName,
  showSupplier = false,
  tick,
  showOps,
}: {
  line: BoardLine;
  view: View;
  money: Intl.NumberFormat;
  canValidate: boolean;
  canBuy: boolean;
  busy: string | null;
  onRun: (key: string, fn: () => Promise<{ success: boolean; error?: string }>) => Promise<void>;
  sap: SapStatus;
  /** This supplier's other open lines with no PR, which a PR link can be applied to as well. */
  siblings: number[];
  supplierName: string;
  /** Grouped by entity, the card no longer says whose line this is, so the row does. */
  showSupplier?: boolean;
  /** The send-to-Ops tick box: a box, an empty cell ('none'), or no column at all (null). */
  tick: { on: boolean; toggle: () => void } | 'none' | null;
  /** The country runs Ops validation, so say who validates the line. */
  showOps: boolean;
}) {
  const [linking, setLinking] = useState(false);
  /* Return asks why before it goes: the reason is what the other side acts on. */
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState('');
  const ls: LineSap = lineSap(line, sap);
  const sapPo = primaryPo(ls.pos, sap);
  const sapPr = ls.pr;
  const canLink = canBuy && line.stage !== 'closed';
  const [draft, setDraft] = useState({
    onHire: line.onHire,
    days: line.days === null ? '' : String(line.days),
    qty: String(line.qty),
    opsNote: line.opsNote,
    poNumber: line.poNumber,
    erpStatus: line.erpStatus ?? '',
    supplierInvoice: line.supplierInvoice === null ? '' : String(line.supplierInvoice),
  });

  const delta = compareToPrevious({ qty: line.qty, rate: line.rate }, line.previous);
  const value = lineValue(line.qty, line.rate);
  /* Saved on the line once SAP shows them; live from SAP for a GR posted since the last save. */
  const grNumbers = [
    ...new Set([
      ...(line.grNumber ? line.grNumber.split(/,\s*/) : []),
      ...ls.pos.flatMap((po) => sap.pos[po]?.grDocs ?? []),
      ...(line.poNumber ? (sap.pos[line.poNumber]?.grDocs ?? []) : []),
    ]),
  ].sort();

  /* Ops may edit only before validation; the buyer only after it. The two windows do not
     overlap, which is what makes "who changed this" answerable. */
  const opsEditable =
    canValidate &&
    (line.stage === 'awaiting_supplier' ||
      line.stage === 'submitted' ||
      /* A line Ops returned is the buyer's until it is sent back. */
      (line.stage === 'returned' && line.returnedTo === 'ops'));
  const buyerEditable = canBuy && (line.stage === 'validated' || line.stage === 'returned');

  const key = 'line:' + line.id;
  const working = busy === key;

  const moves = [
    ...(canValidate ? movesFor(line.stage, 'ops') : []),
    ...(canBuy ? movesFor(line.stage, 'buyer') : []),
  ]
    .filter((v, i, a) => a.indexOf(v) === i)
    /* Ops cannot validate a line whose supplier-proposed terms a buyer has not decided on. */
    .filter((to) => !(to === 'validated' && line.changeStatus === 'pending'))
    /* A line Ops returned waits on the buyer, who sends it to Ops again. */
    .filter(
      (to) => !(line.stage === 'returned' && line.returnedTo !== 'ops' && to === 'submitted'),
    );

  return (
    <tr className="border-t border-slate-100 align-middle">
      {tick !== null && (
        <td className="py-2.5 pl-4">
          {tick !== 'none' && (
            <input
              type="checkbox"
              checked={tick.on}
              onChange={tick.toggle}
              className="h-4 w-4 accent-[#307c4c]"
              aria-label={`Send ${line.description} to Ops`}
            />
          )}
        </td>
      )}
      <td className="px-4 py-2.5">
        <div className="flex items-start gap-2">
          {!line.onHire && (
            <span className="mt-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
              OFF
            </span>
          )}
          <div className="min-w-0">
            <div className="truncate font-medium text-slate-800">{line.description}</div>
            {showSupplier && (
              <div className="truncate text-[11.5px] text-slate-500">{supplierName}</div>
            )}
            <div className="mt-0.5 flex flex-wrap gap-x-2 font-mono text-[10.5px] text-slate-400">
              {line.entity && !showSupplier && (
                <span className="rounded bg-emerald-50 px-1 font-sans font-semibold text-[#307c4c]">
                  {line.entity}
                </span>
              )}
              {line.assetRef && <span>{line.assetRef}</span>}
              <span>{line.segment}</span>
              <span>{line.costCenter}</span>
              {line.serviceNumber && <span>SN {line.serviceNumber}</span>}
            </div>
            {showOps && <OpsValidatorTag line={line} />}
            <SupplierChange
              line={line}
              money={money}
              canDecide={canBuy}
              busy={working}
              onDecide={(accept, updateRegister) =>
                void onRun(key, () =>
                  decideSupplierChange({ lineId: line.id, accept, updateRegister }),
                )
              }
            />
            {line.stage === 'returned' && line.returnReason && (
              <div className="mt-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11.5px] text-red-800">
                <b>
                  Returned{line.returnedBy ? ` by ${line.returnedBy}` : ''}
                  {line.returnedTo === 'buyer'
                    ? ' to the buyer'
                    : line.returnedTo === 'ops'
                      ? ' to Ops'
                      : ''}
                  :
                </b>{' '}
                {line.returnReason}
                {line.returnedTo === 'buyer' && view === 'buyer' && (
                  <div className="mt-0.5 text-red-700">
                    Sort it out, then tick it and send it to Ops again.
                  </div>
                )}
              </div>
            )}
            {line.opsNote && !opsEditable && (
              <div className="mt-0.5 text-[11.5px] italic text-slate-500">{line.opsNote}</div>
            )}
          </div>
        </div>
      </td>

      {view === 'ops' ? (
        <>
          <td className="px-2 py-2.5">
            <input
              type="checkbox"
              checked={draft.onHire}
              disabled={!opsEditable}
              onChange={(e) => setDraft({ ...draft, onHire: e.target.checked })}
              className="h-4 w-4 accent-[#307c4c] disabled:opacity-40"
              aria-label="Still on hire"
            />
          </td>
          <td className="px-2 py-2.5 text-right">
            <Num
              value={draft.days}
              disabled={!opsEditable}
              onChange={(v) => setDraft({ ...draft, days: v })}
            />
          </td>
          <td className="px-2 py-2.5 text-right">
            <Num
              value={draft.qty}
              disabled={!opsEditable}
              onChange={(v) => setDraft({ ...draft, qty: v })}
            />
          </td>
          <td className="px-2 py-2.5 text-right font-mono text-[12.5px] text-slate-500">
            {line.rate === null ? '—' : money.format(line.rate)}
          </td>
          <td className="px-2 py-2.5 text-right font-mono font-semibold text-slate-800">
            {money.format(value)}
          </td>
          <td className="px-2 py-2.5 text-right">
            <Delta delta={delta} money={money} />
          </td>
        </>
      ) : (
        <>
          <td className="px-2 py-2.5 text-right font-mono font-semibold text-slate-800">
            {money.format(value)}
          </td>
          <td className="px-2 py-2.5">
            <div className="flex items-center gap-1.5">
              {line.prNumber ? (
                <>
                  <span className="font-mono text-[12px] text-slate-800">{line.prNumber}</span>
                  {line.prAuto === 'exact' && (
                    <span
                      className="rounded bg-[#e6f1ea] px-1 py-0.5 text-[10px] font-semibold text-[#1d4f31]"
                      title="Linked automatically: the one PR from this supplier in SAP worth exactly this line."
                    >
                      Auto
                    </span>
                  )}
                  {prNeedsCheck(line.prAuto) && (
                    <>
                      <span
                        className="rounded bg-amber-50 px-1 py-0.5 text-[10px] font-semibold text-amber-800"
                        title={
                          line.prAuto === 'near'
                            ? 'Linked automatically, not certain: the one PR from this supplier within 1% of this line. Confirm it or Change it.'
                            : "Linked automatically, not certain: this supplier's only PR in SAP for the cycle, but its value differs from the line's. Confirm it or Change it."
                        }
                      >
                        Check
                      </span>
                      {canLink && (
                        <button
                          type="button"
                          onClick={() => void onRun(key, () => confirmLinePr([line.id]))}
                          className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#1d4f31] hover:bg-[#e6f1ea]"
                          title="This PR is right"
                        >
                          Confirm
                        </button>
                      )}
                    </>
                  )}
                </>
              ) : (
                <span className="text-[12px] text-slate-400">—</span>
              )}
              {canLink && (
                <button
                  type="button"
                  onClick={() => setLinking(true)}
                  className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                    line.prNumber
                      ? 'text-slate-500 hover:bg-slate-100'
                      : 'bg-[#307c4c] text-white hover:opacity-90'
                  }`}
                >
                  {line.prNumber ? 'Change' : 'Link PR'}
                </button>
              )}
            </div>
            {linking && (
              <PrLinkDialog
                line={line}
                supplierName={supplierName}
                siblings={siblings}
                money={money}
                onClose={() => setLinking(false)}
                onDone={(fn) => {
                  setLinking(false);
                  void onRun(key, fn);
                }}
              />
            )}
            {sapPr && (
              <div
                className={`mt-0.5 px-1.5 text-[10.5px] ${sapPr.release === 'released' ? 'text-slate-400' : 'text-amber-700'}`}
                title={sapPr.waitingWith ? `Waiting with ${sapPr.waitingWith}` : undefined}
              >
                {PR_RELEASE_LABEL[sapPr.release]}
                {sapPr.converted ? ' · on PO' : ''}
                {sapPr.release !== 'released' && sapPr.waitingWith ? ` · ${sapPr.waitingWith}` : ''}
              </div>
            )}
          </td>
          <td className="px-2 py-2.5">
            {buyerEditable ? (
              <Text
                value={draft.poNumber}
                placeholder="PO"
                onChange={(v) => setDraft({ ...draft, poNumber: v })}
              />
            ) : (
              <span className="font-mono text-[12px] text-slate-800">
                {line.poNumber || ls.pos.join(', ') || <span className="text-slate-400">—</span>}
              </span>
            )}
            {!line.poNumber && ls.pos.length > 1 && (
              <div className="mt-0.5 text-[10.5px] text-amber-700">
                SAP split this PR into {ls.pos.length} POs
              </div>
            )}
          </td>
          <td className="px-2 py-2.5">
            {sapPo ? (
              <SapPoCell po={sapPo} money={money} />
            ) : sap.ok && ls.stage !== 'po' ? (
              <PrStageCell ls={ls} />
            ) : (
              <>
                {sap.ok && line.poNumber.trim() && (
                  <div className="mb-1 inline-block rounded bg-red-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-red-700">
                    PO not in SAP
                  </div>
                )}
                <ManualErpStatus
                  value={draft.erpStatus}
                  disabled={!buyerEditable}
                  onChange={(v) => setDraft({ ...draft, erpStatus: v })}
                />
              </>
            )}
          </td>
          {/* The GR (goods receipt / service entry) number SAP posted against the PO, filled in
              by RRSM, never typed (25 Nov 2026; it replaced the invoice column). */}
          <td className="px-2 py-2.5">
            {grNumbers.length ? (
              <div className="font-mono text-[12px] leading-snug text-slate-800">
                {grNumbers.map((g) => (
                  <div key={g}>{g}</div>
                ))}
              </div>
            ) : (
              <span className="text-[12px] text-slate-400">—</span>
            )}
          </td>
        </>
      )}

      <td className="px-4 py-2.5">
        {/* Wraps rather than widening the table: with the sidebar pinned, a validated line's four
            controls would otherwise push Return off the edge into a sideways scroll. */}
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <span
            className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${STAGE_TONE[line.stage]}`}
          >
            {STAGE_LABEL[line.stage]}
          </span>

          {(opsEditable || buyerEditable) && (
            <button
              onClick={() =>
                void onRun(key, () =>
                  view === 'ops'
                    ? saveOpsLine({
                        lineId: line.id,
                        onHire: draft.onHire,
                        days: draft.days === '' ? null : Number(draft.days),
                        qty: Number(draft.qty || 0),
                        opsNote: draft.opsNote,
                      })
                    : saveBuyerRefs({
                        lineId: line.id,
                        poNumber: draft.poNumber,
                        erpStatus: (draft.erpStatus || null) as ErpStatus | null,
                        supplierInvoice:
                          draft.supplierInvoice === '' ? null : Number(draft.supplierInvoice),
                      }),
                )
              }
              disabled={working}
              className="rounded border border-slate-200 px-2 py-1 text-[11.5px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              {working ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Save'}
            </button>
          )}

          {moves.map((to) => (
            <button
              key={to}
              onClick={() =>
                to === 'returned'
                  ? setReturning(true)
                  : void onRun(key, () => moveRrsmLine({ lineId: line.id, to }))
              }
              disabled={working || (to === 'returned' && returning)}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] font-semibold disabled:opacity-40 ${
                to === 'returned'
                  ? 'bg-red-50 text-red-700 hover:bg-red-100'
                  : 'text-white hover:opacity-90'
              }`}
              style={to === 'returned' ? undefined : { background: BRAND }}
            >
              {to === 'returned' ? <Undo2 className="h-3 w-3" /> : null}
              {to === 'returned' ? 'Return' : STAGE_LABEL[to]}
            </button>
          ))}
        </div>
        {returning && (
          <div className="ml-auto mt-2 w-full max-w-[13rem] rounded-lg border border-red-200 bg-red-50 p-2 text-left">
            <label className="block text-[11px] font-semibold text-red-800">
              Why are you returning it?
              <textarea
                autoFocus
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  view === 'ops'
                    ? 'e.g. Vehicle was off site 10 to 25 Nov'
                    : 'e.g. Quantity should be 1, the second unit left on 3 Nov'
                }
                className="mt-1 w-full rounded border border-red-200 bg-white px-2 py-1 text-[12px] font-normal text-slate-800 outline-none focus:border-red-400"
              />
            </label>
            <div className="mt-1.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setReturning(false);
                  setReason('');
                }}
                className="text-[11.5px] font-medium text-slate-500 hover:underline"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!reason.trim() || working}
                onClick={() =>
                  void onRun(key, () =>
                    moveRrsmLine({ lineId: line.id, to: 'returned', note: reason.trim() }),
                  )
                }
                className="rounded bg-red-600 px-2 py-1 text-[11.5px] font-semibold text-white disabled:opacity-40"
              >
                {view === 'ops' ? 'Return to buyer' : 'Return to Ops'}
              </button>
            </div>
          </div>
        )}
      </td>
    </tr>
  );
}

/* ─── bits ───────────────────────────────────────────────────────────────────────────────── */

/** The supplier's Delivery Note, Timesheet and Invoice, as downloads, or what is still owed. */
function SupplierDocs({
  supplier,
}: {
  supplier: {
    requires: DocRequirements;
    documents: { id: number; kind: DocKind; fileName: string }[];
  };
}) {
  const items = DOC_KINDS.map((kind) => {
    const doc = supplier.documents.find((d) => d.kind === kind);
    const required = supplier.requires[DOC_FIELD[kind]];
    return { kind, doc, required };
  }).filter((i) => i.doc || i.required);
  if (!items.length) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {items.map(({ kind, doc }) =>
        doc ? (
          <a
            key={kind}
            href={`/api/rrsm/documents/${doc.id}`}
            title={doc.fileName}
            className="inline-flex items-center gap-1 rounded bg-[#e6f1ea] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#1d4f31] hover:underline"
          >
            <FileText className="h-3 w-3" />
            {DOC_LABEL[kind]}
          </a>
        ) : (
          <span
            key={kind}
            className="rounded bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-700"
          >
            {DOC_LABEL[kind]} not uploaded
          </span>
        ),
      )}
    </span>
  );
}

/**
 * A supplier's proposed rate or pricing unit on this line: waiting for a buyer, or what the buyer
 * decided. The buyer accepts (optionally writing it to the register too) or rejects.
 */
function SupplierChange({
  line,
  money,
  canDecide,
  busy,
  onDecide,
}: {
  line: BoardLine;
  money: Intl.NumberFormat;
  canDecide: boolean;
  busy: boolean;
  onDecide: (accept: boolean, updateRegister: boolean) => void;
}) {
  const [toRegister, setToRegister] = useState(true);
  if (!line.changeStatus) return null;
  const proposedRate = line.supplierRate ?? line.rate;
  const proposedUom = line.supplierUom ?? line.uom;
  const terms = (rate: number | null, uom: string) =>
    `${rate === null ? '—' : money.format(rate)} per ${uom}`;

  if (line.changeStatus !== 'pending') {
    return (
      <div className="mt-1 text-[11px] text-slate-500">
        Supplier proposed {terms(proposedRate, proposedUom)} ·{' '}
        <b className={line.changeStatus === 'accepted' ? 'text-[#1d4f31]' : 'text-red-600'}>
          {line.changeStatus === 'accepted' ? 'accepted' : 'rejected'}
        </b>
      </div>
    );
  }

  return (
    <div className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11.5px] text-amber-900">
      <div className="font-semibold">
        Supplier changed the terms: {terms(proposedRate, proposedUom)}
      </div>
      <div className="text-amber-800">
        Agreed: {terms(line.rate, line.uom)}
        {canDecide ? '' : ' · waiting for buyer review before validation'}
      </div>
      {canDecide && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => onDecide(true, toRegister)}
            className="rounded bg-[#307c4c] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
          >
            Accept
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDecide(false, false)}
            className="rounded bg-white px-2 py-1 text-[11px] font-semibold text-red-700 ring-1 ring-red-200 disabled:opacity-40"
          >
            Reject
          </button>
          <label className="inline-flex items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              checked={toRegister}
              onChange={(e) => setToRegister(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#307c4c]"
            />
            Also update the service register
          </label>
        </div>
      )}
    </div>
  );
}

const RELEASE_TONE: Record<SapPo['release'], string> = {
  released: 'bg-[#e6f1ea] text-[#1d4f31]',
  under_release: 'bg-amber-50 text-amber-700',
  draft: 'bg-slate-100 text-slate-600',
  deleted: 'bg-red-50 text-red-700',
};

/** SAP's word on a PO, read live. Replaces the hand-picked status wherever SAP has the PO. */
function SapPoCell({ po, money }: { po: SapPo; money: Intl.NumberFormat }) {
  const receiptDone = po.receipt === 'service_posted' || po.receipt === 'received';
  const dates = [
    po.createdOn && `Created ${po.createdOn}`,
    po.releasedOn && `released ${po.releasedOn}`,
    po.lastReceiptOn && `entry ${po.lastReceiptOn}`,
  ].filter(Boolean);
  return (
    <div className="min-w-[11rem]">
      <span
        className={`inline-block rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${RELEASE_TONE[po.release]}`}
      >
        {PO_RELEASE_LABEL[po.release]}
      </span>
      {po.release === 'under_release' && po.waitingWith && (
        <div className="mt-0.5 text-[10.5px] text-amber-700">
          With {po.waitingWith}
          {po.daysWaiting !== null ? ` · ${po.daysWaiting}d` : ''}
        </div>
      )}
      {po.release === 'released' && (
        <div
          className={`mt-0.5 text-[10.5px] ${receiptDone ? 'text-[#1d4f31]' : 'text-slate-500'}`}
        >
          {RECEIPT_LABEL[po.receipt]}
        </div>
      )}
      {po.value !== null && (
        <div className="mt-0.5 font-mono text-[10.5px] text-slate-600">
          {money.format(po.value)} {po.currency}
        </div>
      )}
      {dates.length > 0 && (
        <div className="mt-0.5 text-[10px] leading-snug text-slate-400">{dates.join(' · ')}</div>
      )}
    </div>
  );
}

/** Where a line is before SAP has a PO for it: which PR step it is waiting on. */
function PrStageCell({ ls }: { ls: LineSap }) {
  if (ls.stage === 'po') return null;
  const waiting = ls.pr?.waitingWith;
  const tone =
    ls.stage === 'no_pr'
      ? 'bg-slate-100 text-slate-500'
      : ls.stage === 'pr_not_found'
        ? 'bg-red-50 text-red-700'
        : 'bg-amber-50 text-amber-700';
  return (
    <div className="min-w-[11rem]">
      <span className={`inline-block rounded px-1.5 py-0.5 text-[10.5px] font-semibold ${tone}`}>
        {LINE_PR_STAGE_LABEL[ls.stage]}
      </span>
      {ls.stage === 'pr_under_release' && waiting && (
        <div className="mt-0.5 text-[10.5px] text-amber-700">
          With {waiting}
          {ls.pr?.daysWaiting !== null && ls.pr?.daysWaiting !== undefined
            ? ` · ${ls.pr.daysWaiting}d`
            : ''}
        </div>
      )}
      {ls.stage === 'converted_po_pending' && ls.pr?.convertedOn && (
        <div className="mt-0.5 text-[10px] text-slate-400">
          Converted {ls.pr.convertedOn}; picked up on a later SAP load
        </div>
      )}
    </div>
  );
}

/** The old hand-picked SAP status, kept for a PO SAP does not have (or none typed yet). */
function ManualErpStatus({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="w-full min-w-[8.25rem] rounded border border-slate-200 bg-white px-1.5 py-1 text-[12px] outline-none disabled:border-transparent disabled:bg-transparent"
    >
      <option value="">—</option>
      {(Object.keys(ERP_STATUS_LABEL) as ErpStatus[]).map((s) => (
        <option key={s} value={s}>
          {ERP_STATUS_LABEL[s]}
        </option>
      ))}
    </select>
  );
}

function Num({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <input
      inputMode="decimal"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="w-20 rounded border border-slate-200 bg-white px-1.5 py-1 text-right font-mono text-[12.5px] outline-none focus:border-[#6AAF8E] disabled:border-transparent disabled:bg-transparent"
    />
  );
}

function Text({
  value,
  disabled,
  placeholder,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  placeholder?: string;
  onChange: (v: string) => void;
}) {
  return (
    <input
      value={value}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className="w-24 rounded border border-slate-200 bg-white px-1.5 py-1 font-mono text-[12px] outline-none focus:border-[#6AAF8E] disabled:border-transparent disabled:bg-transparent"
    />
  );
}

function Delta({
  delta,
  money,
}: {
  delta: ReturnType<typeof compareToPrevious>;
  money: Intl.NumberFormat;
}) {
  if (delta.kind === 'new') {
    return (
      <span className="rounded bg-[#e6f1ea] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#1d4f31]">
        NEW
      </span>
    );
  }
  if (delta.kind === 'same') return <span className="text-[12px] text-slate-300">—</span>;
  const up = delta.kind === 'up';
  return (
    <span className={`font-mono text-[12px] ${up ? 'text-red-600' : 'text-[#1d4f31]'}`}>
      {up ? '+' : ''}
      {money.format(delta.amount ?? 0)}
      {delta.fraction !== null && (
        <span className="ml-1 text-[10.5px] opacity-70">
          {up ? '+' : ''}
          {Math.round(delta.fraction * 100)}%
        </span>
      )}
    </span>
  );
}

/* ─── Ops validator, per line ────────────────────────────────────────────────────────────── */

/** A line a buyer may (re)send to Ops: anything not yet validated or closed. */
function sendable(l: BoardLine): boolean {
  return l.stage !== 'validated' && l.stage !== 'closed';
}

/** Who validates this line as Ops, and whether it has gone to them yet. */
function OpsValidatorTag({ line }: { line: BoardLine }) {
  const v = line.opsValidator;
  if (!v) {
    return <div className="mt-1 text-[11px] text-slate-400">No Ops validator yet</div>;
  }
  return (
    <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-500" title={v.email}>
      <UserRound className="h-3 w-3" />
      Ops: <span className="font-medium text-slate-700">{v.name}</span>
      {line.opsSentAt ? (
        <span className="text-[#1d4f31]">· sent {line.opsSentAt.slice(0, 10)}</span>
      ) : (
        <span className="text-amber-700">· not sent yet</span>
      )}
    </div>
  );
}

/**
 * The buyer's send-to-Ops bar: how many lines have gone, how many are waiting, one click to send
 * the waiting ones to their usual validators, and the ticked lines to a person from the directory.
 */
function OpsSendPanel({
  lines,
  ticked,
  busy,
  onTickAll,
  onClear,
  onSend,
  onSendUsual,
}: {
  lines: BoardLine[];
  ticked: Set<number>;
  busy: boolean;
  onTickAll: (ids: number[]) => void;
  onClear: () => void;
  onSend: (validator: { email: string; name: string }) => void;
  onSendUsual: () => void;
}) {
  const { btnRef, open: pickerOpen, pos, toggle, close } = usePickerAnchor();
  const open = lines.filter(sendable);
  const sent = open.filter((l) => l.opsSentAt).length;
  const waiting = open.filter((l) => !l.opsSentAt);
  const usual = waiting.filter((l) => l.opsValidator).length;
  const nobody = waiting.length - usual;
  const returned = open.filter((l) => l.stage === 'returned' && l.returnedTo === 'buyer').length;

  /* When every ticked line already has the same usual validator, offer them first. */
  const tickedLines = lines.filter((l) => ticked.has(l.id));
  const same = tickedLines.length
    ? tickedLines.every((l) => l.opsValidator?.email === tickedLines[0].opsValidator?.email)
    : false;
  const suggested = same ? tickedLines[0].opsValidator : null;

  return (
    <section className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[13.5px] font-semibold text-slate-800">Ops validation</h2>
        <span className="text-[12px] text-slate-500">
          {sent} sent · {waiting.length} not sent
          {nobody > 0 ? ` (${nobody} with no validator)` : ''}
          {returned > 0 && (
            <b className="ml-1 text-red-700">
              · {returned} returned by Ops, see the reason on the line
            </b>
          )}
        </span>
      </div>
      <p className="mt-0.5 text-[11.5px] text-slate-500">
        Tick lines and pick who validates them. They get an email, and see only those lines and the
        supplier&apos;s documents. Each line remembers its validator for next month.
      </p>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {usual > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={onSendUsual}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-50"
            style={{ background: BRAND }}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Send {usual} to their usual validator{usual === 1 ? '' : 's'}
          </button>
        )}
        {waiting.length > 0 && (
          <button
            type="button"
            onClick={() => onTickAll(waiting.map((l) => l.id))}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] font-medium text-slate-600 hover:bg-slate-50"
          >
            Tick all not sent ({waiting.length})
          </button>
        )}
      </div>

      {ticked.size > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-[#cfe3d6] bg-[#f1f8f4] px-3 py-2">
          <span className="text-[12.5px] font-semibold text-[#1d4f31]">
            {ticked.size} line{ticked.size === 1 ? '' : 's'} ticked
          </span>
          {suggested && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSend(suggested)}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-50"
              style={{ background: BRAND }}
            >
              <Send className="h-3.5 w-3.5" /> Send to {suggested.name}
            </button>
          )}
          <button
            ref={btnRef}
            type="button"
            disabled={busy}
            onClick={toggle}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50 ${
              suggested
                ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                : 'text-white'
            }`}
            style={suggested ? undefined : { background: BRAND }}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <UserRound className="h-3.5 w-3.5" />
            )}
            {suggested ? 'Someone else…' : 'Pick validator and send…'}
          </button>
          <button
            type="button"
            onClick={onClear}
            className="text-[12px] font-medium text-slate-500 hover:underline"
          >
            Clear
          </button>
          <PickerPortal
            open={pickerOpen}
            pos={pos}
            placeholder="Search the directory for the validator…"
            onPick={(emp) => {
              close();
              onSend({ email: emp.email, name: emp.name });
            }}
            onClose={close}
          />
        </div>
      )}
    </section>
  );
}

/* ─── the next-step banner ───────────────────────────────────────────────────────────────── */

const FILTER_NAME: Partial<Record<SapFilter, string>> = {
  returned: 'lines returned by Ops',
  to_send: 'lines ready for Ops with no validator',
  supplier_change: 'supplier rate changes',
  pr_check: 'PRs to check',
  no_pr: 'lines with no PR',
};

/**
 * The one thing that moves the month on, as a banner with the button that does it, and the rest
 * of what is open as smaller chips. Worked out by `nextActions` from the lines and the country's
 * steps (25 Nov 2026), so a Kuwait buyer is never told to send anything to Ops.
 */
function NextStepBanner({
  actions,
  busy,
  filter,
  onClearFilter,
  onDo,
  suppliersHref,
}: {
  actions: NextAction[];
  busy: string | null;
  filter: SapFilter;
  onClearFilter: () => void;
  onDo: (a: NextAction) => void;
  suppliersHref: string;
}) {
  if (!actions.length) return null;
  const [first, ...rest] = actions;
  const working = busy === 'send-ops' || busy === 'close';
  const tone =
    first.tone === 'done'
      ? 'border-[#cfe3d6] bg-[#f1f8f4]'
      : first.tone === 'wait'
        ? 'border-slate-200 bg-white'
        : 'border-[#307c4c]/40 bg-white ring-1 ring-[#307c4c]/15';

  const button = (a: NextAction, primary: boolean) => {
    if (!a.button) return null;
    const cls = primary
      ? 'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-semibold text-white disabled:opacity-50'
      : 'rounded-md px-2 py-0.5 text-[11.5px] font-semibold text-[#1d4f31] hover:bg-[#e6f1ea]';
    if (a.do.kind === 'page') {
      return (
        <a href={suppliersHref} className={cls} style={primary ? { background: BRAND } : undefined}>
          {a.button}
        </a>
      );
    }
    return (
      <button
        type="button"
        disabled={working}
        onClick={() => onDo(a)}
        className={cls}
        style={primary ? { background: BRAND } : undefined}
      >
        {primary && working && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {a.button}
      </button>
    );
  };

  return (
    <section className={`rounded-xl border px-4 py-3 shadow-sm ${tone}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#307c4c]">
            {first.tone === 'done'
              ? 'All done'
              : first.tone === 'wait'
                ? 'Waiting on others'
                : 'Next step'}
          </div>
          <div className="text-[15px] font-semibold text-slate-900">{first.title}</div>
          <div className="text-[12.5px] text-slate-600">{first.detail}</div>
        </div>
        {button(first, true)}
      </div>
      {rest.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Also
          </span>
          {rest.map((a) => (
            <span
              key={a.key}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] ${
                a.tone === 'wait'
                  ? 'border-slate-200 bg-slate-50 text-slate-500'
                  : 'border-[#cfe3d6] bg-white text-slate-700'
              }`}
            >
              {a.title}
              {button(a, false)}
            </span>
          ))}
        </div>
      )}
      {FILTER_NAME[filter] && (
        <div className="mt-2 text-[12px] text-slate-500">
          Showing only {FILTER_NAME[filter]}.{' '}
          <button
            type="button"
            onClick={onClearFilter}
            className="font-semibold text-[#1d4f31] hover:underline"
          >
            Show all lines
          </button>
        </div>
      )}
    </section>
  );
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
