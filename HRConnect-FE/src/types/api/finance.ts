/** MF-05 finance and Admin business settings, mirroring HRConnect.Application Features/Finance and Features/Settings. */

/** GET /client/dashboard/summary: the Client company's open money and commitments. */
export interface ClientDashboardSummary {
  pendingFeesAmount: number;
  pendingFeesCount: number;
  overdueFeesAmount: number;
  overdueFeesCount: number;
  nextFeeDueDate: string | null;
  refundsOwedAmount: number;
  refundsOwedCount: number;
  sourcingPendingReviewCount: number;
  sourcingNearestReviewDueAt: string | null;
  warrantiesEndingSoonCount: number;
  warrantyWithinDays: number;
  openReplacementSlotsCount: number;
  currencyCode: string;
}

export interface FinancePage<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export interface BusinessSetting {
  key: string;
  group: string;
  label: string;
  description: string;
  type: 'INTEGER' | 'DECIMAL';
  value: number;
  defaultValue: number;
  min: number;
  max: number;
  unit: string;
  source: string;
  isOverridden: boolean;
  updatedBy?: string | null;
  updatedAt?: string | null;
  /** Email of the admin who last changed it. */
  updatedByName?: string | null;
}

export type ServiceFeeStatus = 'PENDING' | 'DUE' | 'PAID' | 'OVERDUE' | 'CANCELLED';
/**
 * PLACEMENT = HEADHUNT_COD placement; DEPOSIT / SETTLEMENT / CREDIT = CV_SOURCING job.
 * CREDIT and REPLACEMENT_REFUND (replacement slot expired, nobody sent to the Client) are owed to the Client.
 */
export type ServiceFeeKind = 'PLACEMENT' | 'DEPOSIT' | 'SETTLEMENT' | 'CREDIT' | 'REPLACEMENT_REFUND';
export type CommissionStatus = 'PENDING' | 'IN_WARRANTY' | 'ON_HOLD' | 'EARNED' | 'PAYABLE' | 'PAID' | 'CANCELLED';
export type PayoutStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

/** What a Client pays online: a service fee (HH / SS) by its id, or a CV_APPLICATION posting fee by its job id. */
export type OnlinePaymentTargetType = 'SERVICE_FEE' | 'POSTING_FEE';

export type OnlinePaymentStatus = 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'NEEDS_REVIEW';

export interface OnlinePaymentResult {
  onlinePaymentId: string;
  targetType: OnlinePaymentTargetType;
  targetId: string;
  amount: number;
  currencyCode: string;
  status: OnlinePaymentStatus;
  providerTransactionNo: string | null;
  responseCode: string | null;
  paidAt: string | null;
}

export interface ServiceFee {
  serviceFeeId: string;
  /** Null for CV_SOURCING fees. */
  placementId: string | null;
  kind?: ServiceFeeKind;
  jobId?: string | null;
  companyId: string;
  companyName?: string | null;
  jobTitle?: string | null;
  candidateName?: string | null;
  baseSalary: number;
  feeMultiplier: number;
  amount: number;
  currencyCode: string;
  dueDate: string;
  status: ServiceFeeStatus;
  reconciliationStatus?: 'PENDING' | 'CONFIRMED' | 'FLAGGED' | null;
  /** CV_SOURCING job terms, so a deposit / settlement can be explained as CVs × price per CV. */
  sourcingTarget?: number | null;
  sourcingPricePerCv?: number | null;
  sourcingCounted?: number | null;
  /** REPLACEMENT_REFUND: when the replacement slot it comes from ran out. */
  replacementExpiredAt?: string | null;
  paidAt?: string | null;
  paymentReference?: string | null;
  createdAt: string;
  serviceTypeCode?: string | null;
  daysOverdue?: number | null;
  paymentSubmittedAt?: string | null;
  pendingOnlinePayment?: boolean;
  placementStartDate?: string | null;
}

export interface CommissionBonusBreakdown {
  baseCommissionAmount: number;
  affiliateTierCode: string;
  affiliateTierLabel: string;
  tierBonusPercent: number;
  tierBonusAmount: number;
  cvMatchScore?: number | null;
  cvMatchTier?: string | null;
  cvQualityBonusPercent: number;
  cvQualityBonusAmount: number;
  totalBonusPercent: number;
  /** Amount as first calculated (base + bonus), kept from the calculation snapshot. */
  originalCommissionAmount: number;
  /** True when an Admin adjustment changed the amount after the bonus was calculated. */
  isAdjusted: boolean;
}

export interface Commission {
  commissionId: string;
  /** HEADHUNT_COD placement; null for a CV_SOURCING commission (see sourcingDeliveryId). */
  placementId: string | null;
  sourcingDeliveryId?: string | null;
  /** Job of the placement or delivery; used to refer a replacement after a voided warranty. */
  jobId?: string | null;
  replacementSlotId?: string | null;
  replacementSlotStatus?: 'WAITING_PAYMENT' | 'OPEN' | 'FILLED' | 'CANCELLED' | 'EXPIRED' | string | null;
  replacementExpiresAt?: string | null;
  attributionId: string;
  affiliateId: string;
  affiliateName?: string | null;
  jobTitle?: string | null;
  candidateName?: string | null;
  amount: number;
  baseAmount?: number | null;
  status: CommissionStatus;
  milestoneType?: string | null;
  warrantyEndDate?: string | null;
  warrantyStatus?: string | null;
  serviceFeeStatus?: ServiceFeeStatus | null;
  approvedAt?: string | null;
  createdAt: string;
  /** Only returned to users who record payouts (payout.manage). */
  affiliateBank?: AffiliateBank | null;
  bonusBreakdown?: CommissionBonusBreakdown | null;
}

export interface AffiliateBank {
  bankName?: string | null;
  bankAccountNumber?: string | null;
  bankAccountHolder?: string | null;
  bankBranch?: string | null;
}

/** GET/PUT /affiliates/profile/me/bank-account (the GET response is not wrapped in an envelope). */
export interface AffiliateBankAccount extends AffiliateBank {
  affiliateId?: string;
  displayName?: string | null;
  updatedAt?: string | null;
}

export interface Payout {
  payoutId: string;
  commissionId: string;
  amount: number;
  payoutDate?: string | null;
  method?: string | null;
  transactionReference?: string | null;
  status: PayoutStatus;
  attemptNo: number;
  createdAt: string;
  affiliateName?: string | null;
  candidateName?: string | null;
  jobTitle?: string | null;
}

export type WarrantyStatus = 'ACTIVE' | 'CLAIMED' | 'PASSED' | 'VOIDED';

export interface Warranty {
  warrantyId: string;
  placementId: string;
  companyName?: string | null;
  jobTitle?: string | null;
  candidateName?: string | null;
  position?: string | null;
  startDate: string;
  endDate?: string | null;
  status: WarrantyStatus;
  placementStatus: string;
  resultNote?: string | null;
  serviceFeeStatus?: ServiceFeeStatus | null;
  serviceFeeAmount?: number | null;
  commissionStatus?: CommissionStatus | null;
  commissionAmount?: number | null;
  jobId?: string | null;
  daysRemaining?: number | null;
  claimReportedAt?: string | null;
  lastWorkingDate?: string | null;
  resignationReason?: string | null;
  replacementSlotId?: string | null;
  replacementSlotStatus?: ReplacementSlotStatus | string | null;
  replacementExpiresAt?: string | null;
  serviceFeeDueDate?: string | null;
}

/** MF-05 replacement slot status */
export type ReplacementSlotStatus =
  | 'WAITING_PAYMENT'
  | 'OPEN'
  | 'FILLED'
  | 'CANCELLED'
  | 'EXPIRED';

/** Full replacement slot details returned by GET /jobs/{jobId}/replacement-slots */
export interface ReplacementSlotDto {
  replacementSlotId: string;
  jobId: string;
  status: ReplacementSlotStatus;
  originalPlacementId: string;
  originalCandidateName: string | null;
  serviceFeeId: string;
  fillWindowDays: number;
  openedAt: string | null;
  expiresAt: string | null;
  extendedAt?: string | null;
  filledByPlacementId: string | null;
  replacementCandidateName: string | null;
  closedAt: string | null;
  cancelReason: string | null;
  concurrencyToken: string;
  createdAt: string;
  /** Tên tin và doanh nghiệp, BE trả kèm từ GET /replacement-slots và /jobs/{id}/replacement-slots. */
  jobTitle?: string | null;
  companyName?: string | null;
  refundPercent?: number | null;
  refundServiceFeeId?: string | null;
  refundAmount?: number | null;
  refundStatus?: ServiceFeeStatus | null;
  cancelRequestedAt?: string | null;
  cancelRequestReason?: string | null;
}

/** Short slot summary returned when resolving a resignation */
export interface ReplacementSummaryDto {
  replacementSlotId: string;
  jobId: string;
  status: ReplacementSlotStatus;
  expiresAt: string | null;
}

/** Body for POST /internal/replacement-slots/{replacementSlotId}/cancel */
export interface CancelReplacementSlotRequest {
  reason: string;
  concurrencyToken: string;
}

/** Response of POST /placements/{id}/resignation/resolve */
export interface WarrantyClaimResponse {
  placementId: string;
  warrantyStatus: WarrantyStatus;
  placementStatus: string;
  commissions: { commissionId: string; status: string }[];
  replacement?: ReplacementSummaryDto | null;
}

/** Placement summary item for linking warranty / replacement slots */
export interface PlacementListItem {
  placementId: string;
  applicationId: string;
  offerId: string;
  actualStartDate: string;
  position?: string | null;
  department?: string | null;
  status: string;
  candidate: {
    candidateId: string;
    fullName: string;
    email: string;
    phoneNumber?: string | null;
  };
  job: {
    jobId: string;
    title: string;
    companyId: string;
    companyName: string;
  };
}

export interface ServiceFeeCurrencySummary {
  currencyCode: string;
  unpaidAmount: number;
  unpaidCount: number;
  overdueAmount: number;
  overdueCount: number;
  paidAmount: number;
  paidCount: number;
  pendingRefundAmount: number;
  pendingRefundCount: number;
  paidRefundAmount: number;
  paidRefundCount: number;
}

export interface ServiceFeeSummary {
  unpaidAmount: number;
  unpaidCount: number;
  overdueAmount: number;
  overdueCount: number;
  paidAmount: number;
  paidCount: number;
  pendingRefundAmount: number;
  pendingRefundCount: number;
  paidRefundAmount: number;
  paidRefundCount: number;
  totalCount: number;
  currencyCode: string;
  currencyBreakdowns?: ServiceFeeCurrencySummary[] | null;
}

export interface JobLedgerSummary {
  currencyCode: string;
  totalCollected: number;
  totalAffiliatePaid: number;
  totalClientRefunded: number;
  netPlatformBalance: number;
  pendingCollect: number;
  pendingAffiliatePayout: number;
  pendingClientRefund: number;
  jobCount: number;
}

export interface JobLedgerItem {
  jobId: string;
  jobTitle: string;
  companyName: string;
  serviceTypeCode: string;
  jobStatus: string;
  currencyCode: string;
  collectedAmount: number;
  affiliatePaidAmount: number;
  clientRefundedAmount: number;
  netPlatformBalance: number;
  pendingCollectAmount: number;
  pendingAffiliatePayoutAmount: number;
  pendingClientRefundAmount: number;
  transactionCount: number;
  lastActivityAt: string | null;
}

export interface JobLedgerListResponse {
  items: JobLedgerItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  summaries: JobLedgerSummary[];
}

export interface JobLedgerTransaction {
  entryId: string;
  occurredAt: string;
  direction: 'IN' | 'OUT_AFFILIATE' | 'OUT_REFUND' | string;
  category: string;
  label: string;
  counterpartyName: string;
  counterpartyRole: string;
  channel: string | null;
  reference: string | null;
  amount: number;
  signedAmount: number;
  currencyCode: string;
  runningBalance: number;
  status: string;
}

export interface JobLedgerPendingItem {
  entryId: string;
  direction: 'IN' | 'OUT_AFFILIATE' | 'OUT_REFUND' | string;
  category: string;
  label: string;
  counterpartyName: string;
  amount: number;
  currencyCode: string;
  status: string;
  dueDate: string | null;
}

export interface JobLedgerDetail {
  job: JobLedgerItem;
  transactions: JobLedgerTransaction[];
  pendingItems: JobLedgerPendingItem[];
}

