import { LAPTOP_APPROVAL_STAGES } from '@/types/laptopProcurement';
import type {
  LaptopAccessView,
  LaptopApprovalStageName,
  LaptopPermissionProfile,
  LaptopPermissionRole,
  LaptopRequestActions,
  LaptopRequestStatus,
} from '@/types/laptopProcurement';
import { shortDate, shortDateTime } from '@/lib/format';

// IT Manager / Country Manager / IT Director / Supply Chain Director are shown here for
// convenience, but picking one doesn't write to laptop_permissions — it writes into
// laptop_approver_matrix instead (see assignApproverMatrixRole), which is the actual
// source of that approval authority and the only thing that lets one person hold
// several of those roles across different countries.
export const PERMISSION_ROLE_OPTIONS: LaptopPermissionRole[] = [
  'Requester',
  'IT Manager',
  'Country Manager',
  'IT Director',
  'Supply Chain Director',
  'Admin',
  'Viewer',
];

// The same four stages, seen as permission roles: every approval stage is also a role
// someone can be given in the picker above.
export const APPROVER_MATRIX_ROLES: LaptopPermissionRole[] = [...LAPTOP_APPROVAL_STAGES];

const BASE_PERMISSION_PROFILE: Omit<
  LaptopPermissionProfile,
  'role' | 'label' | 'description' | 'accessView'
> = {
  canViewAll: false,
  canViewEveryCountry: false,
  canCreateRequests: true,
  canManageData: false,
  canManagePermissions: false,
  canDeleteRecords: false,
  canReject: false,
  canReviewItManager: false,
  canReviewCountryManager: false,
  canReviewItDirector: false,
  canReviewScmDirector: false,
};

export const PERMISSION_PROFILES: Record<LaptopPermissionRole, LaptopPermissionProfile> = {
  Requester: {
    ...BASE_PERMISSION_PROFILE,
    role: 'Requester',
    label: 'Requester',
    description:
      'Can raise laptop / desktop procurement requests and cancel their own before review.',
    accessView: 'requester',
  },
  'IT Manager': {
    ...BASE_PERMISSION_PROFILE,
    role: 'IT Manager',
    label: 'IT Manager',
    description:
      'Checks condition and inventory, then repairs, assigns from inventory, or sends for procurement approval.',
    accessView: 'reviewer',
    canViewAll: true,
    canReject: true,
    canReviewItManager: true,
  },
  'Country Manager': {
    ...BASE_PERMISSION_PROFILE,
    role: 'Country Manager',
    label: 'Country Manager',
    description: 'Approves procurement requests after IT review.',
    accessView: 'reviewer',
    canViewAll: true,
    canReject: true,
    canReviewCountryManager: true,
  },
  'IT Director': {
    ...BASE_PERMISSION_PROFILE,
    role: 'IT Director',
    label: 'IT Director',
    description: 'Approves procurement requests after the Country Manager.',
    accessView: 'reviewer',
    canViewAll: true,
    canReject: true,
    canReviewItDirector: true,
  },
  'Supply Chain Director': {
    ...BASE_PERMISSION_PROFILE,
    role: 'Supply Chain Director',
    label: 'Supply Chain Director',
    description: 'Final approval to procure new devices after the IT Director.',
    accessView: 'reviewer',
    canViewAll: true,
    canReject: true,
    canReviewScmDirector: true,
  },
  Admin: {
    ...BASE_PERMISSION_PROFILE,
    role: 'Admin',
    label: 'Admin',
    description: 'Full access to data, permissions, every approval step, and deletion.',
    accessView: 'admin',
    canViewAll: true,
    canViewEveryCountry: true,
    canCreateRequests: true,
    canManageData: true,
    canManagePermissions: true,
    canDeleteRecords: true,
    canReject: true,
    canReviewItManager: true,
    canReviewCountryManager: true,
    canReviewItDirector: true,
    canReviewScmDirector: true,
  },
  Viewer: {
    ...BASE_PERMISSION_PROFILE,
    role: 'Viewer',
    label: 'Viewer',
    description:
      'Read-only access to every request, the dashboard, and analytics, across every country — cannot create, approve, reject, or manage anything.',
    accessView: 'viewer',
    canViewAll: true,
    canViewEveryCountry: true,
    canCreateRequests: false,
  },
};

export type LaptopPermissionKey = keyof Omit<
  LaptopPermissionProfile,
  'role' | 'label' | 'description' | 'accessView'
>;

const PERMISSION_OWNER_LABELS: Partial<Record<LaptopPermissionKey, string>> = {
  canReviewItManager: 'IT Manager',
  canReviewCountryManager: 'Country Manager',
  canReviewItDirector: 'IT Director',
  canReviewScmDirector: 'Supply Chain Director',
};

export function getPermissionProfile(role: string | null | undefined): LaptopPermissionProfile {
  return (
    PERMISSION_PROFILES[(role || 'Requester') as LaptopPermissionRole] ??
    PERMISSION_PROFILES.Requester
  );
}

export function getLaptopAccessView(role: string | null | undefined): LaptopAccessView {
  return getPermissionProfile(role).accessView;
}

export function canUseLaptopAdmin(accessView: LaptopAccessView): boolean {
  return accessView === 'admin';
}

export function canUseLaptopAnalytics(accessView: LaptopAccessView): boolean {
  return accessView === 'reviewer' || accessView === 'admin' || accessView === 'viewer';
}

/* There is deliberately no canUseLaptopOperationalPages here any more. It listed all four
   access views, so it was always true, and the guard built on it could never throw — eight
   action call sites and four page redirects looked like access control and enforced nothing.
   Every view can reach the operational pages; what a Viewer may actually DO is decided by
   canCreateRequests and the approver matrix, which are real checks. If Viewer should be kept
   out of these pages, that is a product decision and needs a predicate that can return false. */

// My Work and Delegate are both about acting on (or handing off authority over)
// requests — Viewer holds no approval authority, so it's deliberately excluded here
// even though it can see everything elsewhere.
export function canUseLaptopReviewerQueue(accessView: LaptopAccessView): boolean {
  return accessView === 'reviewer' || accessView === 'admin';
}

const ACCESS_VIEW_RANK: Record<LaptopAccessView, number> = {
  requester: 0,
  viewer: 1,
  reviewer: 2,
  admin: 3,
};

/**
 * Highest-privilege access view across a set (e.g. an actor's own role plus every
 * role they currently hold via delegation). Used so a delegate can actually reach
 * the pages their delegated authority unlocks (Admin Panel, Analytics, Reviewer
 * Queue), not just act on individual requests.
 */
export function bestAccessView(views: LaptopAccessView[]): LaptopAccessView {
  return views.reduce(
    (best, v) => (ACCESS_VIEW_RANK[v] > ACCESS_VIEW_RANK[best] ? v : best),
    'requester' as LaptopAccessView,
  );
}

/* ── Approval chain ───────────────────────────────────────────── */

export const IT_MANAGER_STATUSES: LaptopRequestStatus[] = ['Submitted', 'IT Approval'];

// Shared by the admin panel's requests table (server-side LIMIT/OFFSET) and its
// client-side pagination controls, so the two stay in lockstep.
export const ADMIN_REQUESTS_PAGE_SIZE = 10;

export const APPROVAL_ACTIVE_STATUSES: LaptopRequestStatus[] = [
  'Submitted',
  'IT Approval',
  'CM Approval',
  'IT Director Approval',
  'Supply Chain Director Approval',
];

export const TERMINAL_STATUSES: LaptopRequestStatus[] = [
  'Procure New',
  'Approved',
  'Assign from Inventory',
  'Assign from Inventory & Closed',
  'Repaired & Closed',
  'Rejected',
  'Rejected by CM',
  'Rejected by ITD',
  'Rejected by SCD',
  'Cancelled',
];

export const STATUS_OPTIONS: LaptopRequestStatus[] = [
  'Submitted',
  'IT Approval',
  'CM Approval',
  'IT Director Approval',
  'Supply Chain Director Approval',
  'Procure New',
  'Approved',
  'Assign from Inventory',
  'Assign from Inventory & Closed',
  'Repaired & Closed',
  'Rejected',
  'Rejected by CM',
  'Rejected by ITD',
  'Rejected by SCD',
  'Cancelled',
];

/**
 * What a request is FOR. Stored verbatim on the row, so these strings are data, not labels --
 * the screens show them through REQUEST_TYPE_LABELS and reports group by them.
 *
 * `New Computer (Self)` is an existing employee getting a company computer for the first time.
 * Neither older path fitted: New Employee is HR naming somebody else, and Upgrade/Replacement
 * asks for the serial number of a machine they do not have. It behaves like a self-service
 * request at the front (the requester is the recipient, so the directory fills it in) and like
 * a New Employee request after that (there is no prior device for the IT Manager to describe).
 */
export const REQUEST_TYPE_OPTIONS = [
  'New Employee',
  'New Computer (Self)',
  'Upgrade/Replacement',
  'Unit',
];

/**
 * Is there a prior device in this request?
 *
 * The single answer to a question four screens were each asking in their own words, as
 * `request_type !== 'New Employee'`. That spelling was right while New Employee was the only
 * device-less type and silently wrong the moment a second one existed: a first-time computer
 * for an existing employee would have demanded the brand, model, serial number, age and SAP
 * number of a machine that does not exist.
 *
 * Drives the Existing Device section on the detail screen, its required fields, the exported
 * PDF, and whether the IT Manager may mark a device repaired instead of replaced.
 */
export function laptopRequestHasExistingDevice(requestType: string | null | undefined): boolean {
  const type = (requestType ?? '').trim();
  return type !== 'New Employee' && type !== 'New Computer (Self)';
}

/**
 * Is the requester the recipient?
 *
 * True for every type except New Employee, where HR is raising it for a new hire. Decides
 * whether the directory may fill in the employee id, department, company and cost centre, and
 * whether the "Computer For" fields are shown at all.
 */
export function laptopRequestIsForSelf(requestType: string | null | undefined): boolean {
  return (requestType ?? '').trim() !== 'New Employee';
}

/** The one type that carries a declaration. See the 002 migration for why it is a column. */
export function laptopRequestNeedsFirstComputerDeclaration(
  requestType: string | null | undefined,
): boolean {
  return (requestType ?? '').trim() === 'New Computer (Self)';
}

/** The wording, in one place: the form, the server refusal, the detail screen and the PDF. */
export const FIRST_COMPUTER_DECLARATION =
  'I declare that I have not previously received or been assigned a company computer.';

export const DEVICE_TYPE_OPTIONS = ['Laptop', 'Desktop'];

export const DEVICE_AGE_OPTIONS = ['< 1 year', '1-3 years', '4-5 years', '5+ years'];

/**
 * The same ages, plus N/A, for the device being *replaced*.
 *
 * A Unit request does not always have a prior machine - sometimes the answer is
 * simply that there isn't one - but every Existing Device field is required
 * before the IT Manager can send the request on. The other five are free text,
 * so "N/A" could always be typed into them; age was a dropdown that offered no
 * way to say it, which left that case with nothing truthful to pick.
 *
 * Not added to DEVICE_AGE_OPTIONS itself: that list also fills the age of a
 * machine being handed out from inventory, and a real device on a shelf always
 * has an age. N/A there would only buy a hole in the inventory record.
 */
export const EXISTING_DEVICE_AGE_OPTIONS = [...DEVICE_AGE_OPTIONS, 'N/A'];

/**
 * The model a requester picks when no catalogued device fits.
 *
 * Lives here rather than beside the Freshservice code so the admin screen can
 * name it without pulling a server-only module into the client bundle. It is
 * priced by rule at a nominal dollar, never from the cost sheet — by definition
 * nobody knows what the device is until the request exists — so the price
 * editor excludes it rather than inviting an admin to key a figure that would
 * be ignored.
 */
export const EXCEPTIONAL_DEVICE_MODEL = 'Other (Exceptional case only)';

/**
 * What an exceptional device is worth on the WIP: one dollar.
 *
 * Not zero, and not blank. The Freshservice field is a mandatory decimal, so it
 * has to carry a number; zero would read as "this device was free" and is
 * indistinguishable from an unfilled field. A dollar is obviously a
 * placeholder, so it satisfies the form while telling whoever handles the WIP
 * that the figure still has to be established.
 */
export const EXCEPTIONAL_DEVICE_PRICE_USD = 1;

/**
 * Stamped on prices seeded as placeholders rather than set by a person.
 *
 * The whole reason the $100 default moved out of the code: a figure nobody has
 * reviewed now looks different from one an admin keyed, and the Devices tab can
 * say how many are still guesses. Saving over a seeded row replaces this with
 * the admin's address, so reviewing a price is what stops it counting as one.
 *
 * Repeated literally in 005_seed_placeholder_prices.sql — SQL cannot import it.
 */
export const PLACEHOLDER_PRICE_MARKER = 'seed:placeholder';

export const COUNTRY_OPTIONS = [
  'Saudi Arabia',
  'Abu Dhabi',
  'HQ Dubai',
  'Qatar',
  'Kuwait',
  'Oman',
  'Bahrain',
  'Egypt',
  'Algeria',
  'Iraq',
  'Libya',
  'Yemen',
  'Chad',
  'India',
  'Indonesia',
  'Other',
];

/** Trim + lowercase — the one canonical form for comparing country names. */
export function normaliseLaptopCountry(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/**
 * Resolve a typed country to the exact spelling an approver-matrix row should be
 * stored under, or null when it isn't a country this app knows.
 *
 * laptop_approver_matrix.country is free text, and authorization compares it
 * case/whitespace-insensitively — so a row saved as ' oman' is a second, invisible
 * Oman: reviewers resolve their authority from it while notification routing and the
 * Assigned Approvers panel keep reading the other one, and the approval silently goes
 * nowhere. Writes therefore have to land on one canonical spelling.
 *
 * `existing` (the countries already on the matrix) wins over COUNTRY_OPTIONS, for two
 * reasons: legacy rows like EOS / Jordan / Malaysia predate COUNTRY_OPTIONS and have to
 * stay editable, and reusing the stored spelling is what stops a case variant from
 * inserting a duplicate row next to the one that already exists.
 */
export function resolveLaptopMatrixCountry(
  value: string | null | undefined,
  existing: readonly string[] = [],
): string | null {
  const target = normaliseLaptopCountry(value);
  if (!target) return null;
  const match = (list: readonly string[]) => list.find((c) => normaliseLaptopCountry(c) === target);
  return match(existing) ?? match(COUNTRY_OPTIONS) ?? null;
}

export const SEGMENT_OPTIONS = [
  'Hydraulic Fracturing',
  'Ops Support',
  'Well Testing Services',
  'Coiled Tubing Services',
  'Mgmt. (Country Overhead)',
  'Cementing Services',
  'Logging Services',
  'Slick Line Services',
  'Directional Drilling',
  'Tubular Running Services',
  'ESG Impact',
  'Drilling Services',
  'Stimulation & Pumping Services',
  'Pipelines & Industrial Services',
  'Integrated Project Management',
  'Fishing & Remedial',
  'Thru Tubing Services',
  'Artificial Lift',
  'Drilling Fluids',
  'Drilling & Workover',
  'Other',
];

export function isActiveApprovalStatus(status: LaptopRequestStatus): boolean {
  return APPROVAL_ACTIVE_STATUSES.includes(status);
}

// True once IT Manager has assigned a specific second-hand unit (via "Assign existing
// laptop") — used to tell that path apart from a genuine new-device procurement once
// both are sitting at the same 'CM Approval' / 'Supply Chain Director Approval' statuses.
export function laptopHasAssignedUnit(request: {
  assigned_serial_no?: string | null;
  assigned_model?: string | null;
  assigned_age?: string | null;
}): boolean {
  return Boolean(request.assigned_serial_no || request.assigned_model || request.assigned_age);
}

// True once the Country Manager has ever flagged this request for a brand new device
// (via "Procure New") — persists through the rest of the chain (see
// procure_new_requested) so the final sign-off at Supply Chain Director can still tell
// a genuine new-device procurement apart from a plain approval, even once both are
// funneling through the same IT Director / SC Director steps.
export function laptopIsProcureNewFlow(request: {
  procure_new_requested?: boolean | null;
}): boolean {
  return Boolean(request.procure_new_requested);
}

export function getNextApprovalStatus(
  currentStatus: LaptopRequestStatus,
  hasAssignedUnit: boolean,
  isProcureNewFlow: boolean,
): LaptopRequestStatus | null {
  const transitions: Partial<Record<LaptopRequestStatus, LaptopRequestStatus>> = {
    Submitted: 'CM Approval',
    'IT Approval': 'CM Approval',
    // Country Manager's plain "Approve" only continues on to IT Director / SC Director
    // for a genuine new-device procurement — IT Director and SC Director only need to
    // weigh in on brand-new device spend. Assigning from inventory (or, on the rare
    // legacy path, a plain approval with nothing procured or assigned at all) ends the
    // chain right here at Country Manager.
    'CM Approval': isProcureNewFlow
      ? 'IT Director Approval'
      : hasAssignedUnit
        ? 'Assign from Inventory'
        : 'Approved',
    'IT Director Approval': 'Supply Chain Director Approval',
    // Final sign-off: a genuine new-device procurement lands on 'Procure New' — checked
    // first since it's sticky and wins even if an earlier IT-Manager-assigned unit is
    // still on the request (kept around purely so IT Manager can see what to replace,
    // see laptopHasAssignedUnit's callers); otherwise an assigned-inventory unit lands
    // on 'Assign from Inventory'; a plain approval (nothing procured or assigned) lands
    // on 'Approved'.
    'Supply Chain Director Approval': isProcureNewFlow
      ? 'Procure New'
      : hasAssignedUnit
        ? 'Assign from Inventory'
        : 'Approved',
  };
  return transitions[currentStatus] ?? null;
}

/**
 * Every status, in the order a request would meet them. The admin override offers all of them.
 *
 * Declared here rather than derived from the `LaptopRequestStatus` union, because a union is a
 * type and vanishes at runtime: a dropdown needs values. The order is the workflow's, not
 * alphabetical, so the list reads as a journey — the four terminal rejections sit together at the
 * end rather than scattered through the approvals.
 *
 * Separate from `STATUS_OPTIONS`, which is the learner-facing filter and deliberately omits the two
 * intermediate states ('Procure New Details', 'CM Confirm Device') that nobody would filter a list
 * by. An admin unsticking a request needs to be able to put it in exactly those states, so this
 * list is complete and that one is not; a test holds this as a superset of it.
 */
export const LAPTOP_STATUS_ORDER: readonly LaptopRequestStatus[] = [
  'Submitted',
  'IT Approval',
  'CM Approval',
  'Procure New Details',
  'CM Confirm Device',
  'IT Director Approval',
  'Supply Chain Director Approval',
  'Approved',
  'Assign from Inventory',
  'Procure New',
  'Assign from Inventory & Closed',
  'Repaired & Closed',
  'Rejected',
  'Rejected by CM',
  'Rejected by ITD',
  'Rejected by SCD',
  'Cancelled',
];

/**
 * Statuses the tool no longer produces, and so no longer offers as a choice.
 *
 * 'Assign from Inventory & Closed' is written by nothing at all — every
 * reference to it is a read. It looks like the remains of a design where
 * assigning a device and handing it over were separate steps; the handover step
 * went, the status stayed, and it has sat next to 'Assign from Inventory' ever
 * since looking like a meaningful second choice.
 *
 * 'Approved' is produced only by the fallback in getNextApprovalStatus, for a
 * request that finished with nothing procured and nothing assigned. The IT
 * Manager's three decisions each set one or the other, so nothing reaches it —
 * but the branch stays, because a defensive terminal status costs nothing and
 * removing it would leave a request with nowhere to go.
 *
 * 'Procure New Details' and 'CM Confirm Device' are the remains of a longer
 * route, where specifying the device and confirming it were waypoints of their
 * own. Both were collapsed — `submitProcureNewDetails` forwards to 'CM Approval'
 * and the Country Manager's send-back returns to 'IT Approval' — because the
 * same two people were walking steps 1 and 2 twice over. Nothing writes either
 * one now.
 *
 * These two matter more than the first pair, because they are not merely
 * pointless: they are absorbing. `getNextApprovalStatus` and
 * `getRejectStatusForStage` both return null for them, so a request put into
 * one has no move out; and they are in neither APPROVAL_ACTIVE_STATUSES nor
 * TERMINAL_STATUSES, so it also drops out of every pending queue and stat count
 * built from those. Offering them in the override let an admin strand a request
 * somewhere nothing could see it and nothing could move it.
 *
 * All four are kept in the type, the badges and the stat counts. The point is
 * only to stop offering them: a legacy row must still render as itself rather
 * than falling through as an unknown status.
 */
export const VESTIGIAL_STATUSES: readonly LaptopRequestStatus[] = [
  'Approved',
  'Assign from Inventory & Closed',
  'Procure New Details',
  'CM Confirm Device',
];

export function isOfferableLaptopStatus(status: LaptopRequestStatus): boolean {
  return !VESTIGIAL_STATUSES.includes(status);
}

/** What the request list's status filter offers. */
export const STATUS_FILTER_OPTIONS: readonly LaptopRequestStatus[] =
  STATUS_OPTIONS.filter(isOfferableLaptopStatus);

/** What the admin override offers — the only place a status is set by hand. */
export const LAPTOP_OVERRIDE_STATUSES: readonly LaptopRequestStatus[] =
  LAPTOP_STATUS_ORDER.filter(isOfferableLaptopStatus);

/**
 * The stages a request passes through when an admin jumps it from one status to another.
 *
 * An override that moves a request forward has, in effect, signed off every stage between where it
 * was and where it now is, and those stages are stamped with the admin's name so the request does
 * not read as half-approved. Which stages those are depends on the flow: assigning from inventory
 * ends the chain at the Country Manager, so an inventory request that reaches a closing status has
 * never passed IT Director or Supply Chain Director and must not be stamped as though it had.
 * Walking `getNextApprovalStatus` rather than slicing a flat list is what keeps that honest.
 *
 * Returns an empty list for a move that is not forward along the chain — backwards, to a rejection,
 * or to a status this flow never reaches. None of those is an approval, so none of them stamps.
 */
export function laptopStagesPassedByOverride(
  from: LaptopRequestStatus,
  to: LaptopRequestStatus,
  hasAssignedUnit: boolean,
  isProcureNewFlow: boolean,
): LaptopRequestStatus[] {
  if (from === to) return [];
  const passed: LaptopRequestStatus[] = [];
  let current = from;
  // The chain is five stages at its longest; the bound is a cycle guard, not a real limit.
  for (let step = 0; step < 8; step += 1) {
    const next = getNextApprovalStatus(current, hasAssignedUnit, isProcureNewFlow);
    if (!next) return [];
    passed.push(current);
    if (next === to) return passed;
    current = next;
  }
  return [];
}

/**
 * Where a rejection sends the request.
 *
 * Every approver downstream of IT bounces it back to the IT Manager to fix and
 * resend. The IT Manager has nobody to bounce it back to, so theirs is a real
 * refusal: the request ends at 'Rejected' rather than looping. They are the first
 * reviewer and the only one who sees the physical device, so a request that should
 * never have been raised is theirs to stop — until now they could only approve it
 * onward and let someone else say no.
 */
export function getRejectStatusForStage(
  currentStatus: LaptopRequestStatus,
): LaptopRequestStatus | null {
  switch (currentStatus) {
    case 'Submitted':
    case 'IT Approval':
      return 'Rejected';
    case 'CM Approval':
    case 'IT Director Approval':
    case 'Supply Chain Director Approval':
      return 'IT Approval';
    default:
      return null;
  }
}

// Most of this module's callers reach for the stage type here rather than from the types
// file, so the name stays — it is an alias for the one declaration, not a second union.
export type LaptopApprovalStage = LaptopApprovalStageName;

// Which human role currently owns a given status — used both to route the
// approval-chain notification email and, via the read-only status-check API, to let
// an external workflow (e.g. n8n) verify a request is still actually pending before
// escalating, instead of trusting a stale snapshot from when it first fired.
export function getLaptopApprovalStage(status: LaptopRequestStatus): LaptopApprovalStage | null {
  switch (status) {
    case 'Submitted':
    case 'IT Approval':
      return 'IT Manager';
    case 'CM Approval':
      return 'Country Manager';
    case 'IT Director Approval':
      return 'IT Director';
    case 'Supply Chain Director Approval':
      return 'Supply Chain Director';
    default:
      return null;
  }
}

export function getRequiredPermissionForStage(
  currentStatus: LaptopRequestStatus,
): LaptopPermissionKey | null {
  switch (currentStatus) {
    case 'Submitted':
    case 'IT Approval':
      return 'canReviewItManager';
    case 'CM Approval':
      return 'canReviewCountryManager';
    case 'IT Director Approval':
      return 'canReviewItDirector';
    case 'Supply Chain Director Approval':
      return 'canReviewScmDirector';
    default:
      return null;
  }
}

// `ownsCurrentStep` is resolved by the caller — whether the acting identity is the
// named approver (via laptop_approver_matrix, or Admin) for currentStatus's stage on
// this specific request's country. Kept out of this function so it stays a pure,
// DB-free helper; the actual matrix/admin lookup lives in the server action.
export function getLaptopAvailableActions(
  ownsCurrentStep: boolean,
  currentStatus: LaptopRequestStatus,
  hasAssignedUnit: boolean = false,
  isProcureNewFlow: boolean = false,
  requestType?: string | null,
): LaptopRequestActions {
  const nextStatus = getNextApprovalStatus(currentStatus, hasAssignedUnit, isProcureNewFlow);
  const requiredPermission = getRequiredPermissionForStage(currentStatus);
  const isItManagerStage = IT_MANAGER_STATUSES.includes(currentStatus);
  const isCmStage = currentStatus === 'CM Approval';
  /* Specifying the new device happens on the IT Manager's own stage now. It used to
     be a waypoint of its own ('Procure New Details'), which put the same person at
     step 1 and again at step 3 — the CM sending a request back for the device to be
     specified now returns it to step 1, where IT already works. */
  const isProcureDetailsStage = isItManagerStage && isProcureNewFlow;
  return {
    nextStatus,
    canApprove: Boolean(nextStatus && ownsCurrentStep),
    canReject: Boolean(ownsCurrentStep && getRejectStatusForStage(currentStatus)),
    // IT Manager is the only one who checks physical inventory, so only they can
    // resolve a request by assigning a second-hand unit — it then continues through
    // the normal chain (see getNextApprovalStatus) rather than ending immediately.
    canAssignInventory: isItManagerStage && ownsCurrentStep,
    // Only the Country Manager can flag a request as needing a brand new device
    // procured — everyone else just approves forward. Stays available once the
    // request is on the assigned-inventory path, so the CM can still override the IT
    // Manager's pick and send it back for a genuine new-device procurement instead.
    // Hidden once the IT Manager has already specified the device up front (see
    // updateLaptopRequestStatus's procureNew param) — nothing left for the CM to flag.
    canProcureNew: isCmStage && ownsCurrentStep && !isProcureNewFlow,
    // Repairing in place only makes sense when there's an existing physical device to
    // repair. Asked through the shared predicate rather than by naming a type: there are now
    // two device-less types, and the old `!== 'New Employee'` would have offered "mark as
    // repaired" on a first-time computer request with nothing to repair.
    canMarkRepaired:
      isItManagerStage && ownsCurrentStep && laptopRequestHasExistingDevice(requestType),
    canSubmitProcureDetails: isProcureDetailsStage && ownsCurrentStep,
    rejectStatus: getRejectStatusForStage(currentStatus),
    ownerLabel: requiredPermission
      ? (PERMISSION_OWNER_LABELS[requiredPermission] ?? 'Assigned approver')
      : 'No active owner',
  };
}

export type LaptopWorkflowStep = {
  status: LaptopRequestStatus;
  label: string;
  owner: string;
  description: string;
};

export const WORKFLOW_STEPS: LaptopWorkflowStep[] = [
  {
    status: 'Submitted',
    label: 'IT Review',
    owner: 'IT Manager',
    description:
      'IT checks the device condition and inventory, then repairs, assigns from stock, or specifies a new device and sends it for approval.',
  },
  {
    status: 'CM Approval',
    label: 'Country Manager Approval',
    owner: 'Country Manager',
    description:
      'Country Manager approves the request, or sends it back to IT for the device to be specified or changed.',
  },
  {
    status: 'IT Director Approval',
    label: 'IT Director Approval',
    owner: 'IT Director',
    description: 'IT Director reviews the procurement request.',
  },
  {
    status: 'Supply Chain Director Approval',
    label: 'Supply Chain Director Approval',
    owner: 'Supply Chain Director',
    description: 'Supply Chain Director gives the final procurement approval.',
  },
  {
    status: 'Procure New',
    label: 'Procure New',
    owner: 'Workflow Complete',
    description: 'Approved — a new device will be procured.',
  },
];

export function getWorkflowStepIndex(status: LaptopRequestStatus): number {
  // 'IT Approval' is the same step as 'Submitted' — a request bounced back to IT,
  // whether by a rejection or because the device needs specifying, returns to step 1
  // rather than to a waypoint of its own.
  if (status === 'IT Approval') return 0;
  return WORKFLOW_STEPS.findIndex((step) => step.status === status);
}

/* ── Formatting / badges ──────────────────────────────────────── */

export function fmtDate(value: string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return shortDate(d);
}

export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return shortDateTime(d);
}

export function timeAgo(value: string | null | undefined): string {
  if (!value) return '-';
  const diffMs = Date.now() - new Date(value).getTime();
  const mins = Math.floor(diffMs / 60000);
  const hours = Math.floor(diffMs / 3600000);
  const days = Math.floor(diffMs / 86400000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${days}d ago`;
}

// Flat ProcureGuard pill styles: solid tinted fills with light borders.
export function getStatusBadge(status: string): { label: string; className: string; dot: string } {
  const map: Record<string, { label: string; className: string; dot: string }> = {
    Submitted: {
      label: 'Submitted',
      className: 'bg-blue-50 text-blue-700 border-blue-200',
      dot: 'bg-blue-500',
    },
    'IT Approval': {
      label: 'IT Review',
      className: 'bg-amber-50 text-amber-700 border-amber-200',
      dot: 'bg-amber-500',
    },
    'CM Approval': {
      label: 'Country Manager',
      className: 'bg-cyan-50 text-cyan-800 border-cyan-200',
      dot: 'bg-cyan-500',
    },
    'IT Director Approval': {
      label: 'IT Director',
      className: 'bg-teal-50 text-teal-800 border-teal-200',
      dot: 'bg-teal-500',
    },
    'Supply Chain Director Approval': {
      label: 'SC Director',
      className: 'bg-indigo-50 text-indigo-800 border-indigo-200',
      dot: 'bg-indigo-500',
    },
    'Procure New': {
      label: 'Procure New',
      className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      dot: 'bg-emerald-500',
    },
    Approved: {
      label: 'Approved',
      className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      dot: 'bg-emerald-500',
    },
    'Assign from Inventory': {
      label: 'Assign existing laptop',
      className: 'bg-lime-50 text-lime-800 border-lime-200',
      dot: 'bg-lime-500',
    },
    'Assign from Inventory & Closed': {
      label: 'Assigned & Closed',
      className: 'bg-green-50 text-green-700 border-green-200',
      dot: 'bg-green-500',
    },
    'Repaired & Closed': {
      label: 'Repaired & Closed',
      className: 'bg-violet-50 text-violet-800 border-violet-200',
      dot: 'bg-violet-500',
    },
    Rejected: {
      label: 'Rejected',
      className: 'bg-red-50 text-red-700 border-red-200',
      dot: 'bg-red-500',
    },
    'Rejected by CM': {
      label: 'Rejected by CM',
      className: 'bg-red-50 text-red-700 border-red-200',
      dot: 'bg-red-500',
    },
    'Rejected by ITD': {
      label: 'Rejected by ITD',
      className: 'bg-red-50 text-red-700 border-red-200',
      dot: 'bg-red-500',
    },
    'Rejected by SCD': {
      label: 'Rejected by SCD',
      className: 'bg-red-50 text-red-700 border-red-200',
      dot: 'bg-red-500',
    },
    Cancelled: {
      label: 'Cancelled',
      className: 'bg-slate-50 text-slate-600 border-slate-200',
      dot: 'bg-slate-400',
    },
  };
  return (
    map[status] ?? {
      label: status,
      className: 'bg-slate-50 text-slate-600 border-slate-200',
      dot: 'bg-slate-400',
    }
  );
}

export function safeNum(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
