/** Affiliate submission, attribution, library and performance contracts. */
/** Affiliate lists are returned without the success/data envelope. */
export interface TotalCountPage<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export type SubmissionStatus = 'PENDING_CONSENT' | 'ACCEPTED' | 'CONSENT_REJECTED' | 'CONSENT_EXPIRED' | 'BLOCKED_DUPLICATE' | string;

export interface AffiliateSubmission {
  submissionId: string;
  candidateId: string;
  candidateName: string;
  jobId: string;
  jobTitle: string;
  cvId: string;
  status: SubmissionStatus;
  consentStatus: string | null;
  consentExpiresAt: string | null;
  consentRespondedAt: string | null;
  applicationId: string | null;
  attributionId: string | null;
  duplicateOfSubmissionId: string | null;
  reason: string | null;
  submittedAt: string;
}

export interface AffiliateSubmissionDetail extends AffiliateSubmission {
  consentRequestedAt: string | null;
  consentEmailSentAt: string | null;
  candidateEmail: string | null;
  candidatePhone: string | null;
  companyName: string;
  cvTitle: string | null;
  cvFileName: string | null;
  updatedAt: string;
}


export interface AffiliateReferralProgress {
  submissionId: string;
  applicationId: string | null;
  candidateName: string;
  jobTitle: string;
  companyName: string;
  progressStatus: string;
  updatedAt: string;
}

export interface AffiliateAttribution {
  attributionId: string;
  applicationId: string;
  candidateId: string;
  candidateName: string;
  jobId: string;
  jobTitle: string;
  cvId: string;
  attributionRule: string;
  status: string;
  establishedAt: string;
  updatedAt: string;
}

export interface LibraryCandidate {
  candidateId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  hasAccount: boolean;
  activeCvCount: number;
  acceptedSubmissionCount: number;
  lastSubmittedAt: string | null;
}

export interface LibraryCandidateDetail {
  candidateId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  hasAccount: boolean;
  acceptedSubmissionCount: number;
  cvs: {
    cvId: string;
    title: string;
    fileName: string | null;
    status: string;
    createdAt: string;
    acceptedSubmissionCount: number;
    lastUsedAt: string | null;
  }[];
}

export interface SubmitCandidateResult {
  applicationId: string | null;
  attributionId: string | null;
  affiliateId: string;
  submissionId: string;
  candidateId: string;
  jobId: string;
  cvId: string;
  status: SubmissionStatus;
  aiStatus: string;
  consentExpiresAt: string | null;
  emailDeliveryStatus: string;
  submittedAt: string;
  isReplacement: boolean;
  replacementForPlacementId: string | null;
  replacementSlotId: string | null;
}

export interface AffiliateProfile {
  affiliateId: string;
  email: string;
  displayName: string;
  affiliateType: string;
  phone: string | null;
  status: string;
  verifiedAt: string | null;
  contactPerson?: string | null;
  address?: string | null;
  taxInformation?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface AffiliatePerformanceHistoryItem {
  affiliatePerformanceId: string;
  periodStart: string;
  periodEnd: string;
  totalSubmissions: number;
  totalShortlisted: number;
  totalInterviews: number;
  totalPlacements: number;
  submissionToHireRate: number;
  qualityRating: number;
  ratingLabel: string;
  calculationVersion?: string;
  calculatedAt: string;
}

export interface AffiliateTierPolicy {
  silverBonusPercent: number;
  goldBonusPercent: number;
  goodMinScore: number;
  excellentMinScore: number;
  cvHighScoreThreshold: number;
  cvHighBonusPercent: number;
  maxTotalBonusPercent: number;
  minSubmissions: number;
}

export interface AffiliatePerformance {
  affiliateId?: string;
  displayName?: string;
  affiliateType?: string;
  status?: string;
  periodStart?: string;
  periodEnd?: string;
  totalSubmissions: number;
  totalShortlisted: number;
  totalInterviews: number;
  totalPlacements: number;
  submissionToHireRate: number;
  qualityRating?: number;
  ratingLabel: string;
  tierCode?: string | null;
  tierLabel?: string | null;
  tierBonusPercent?: number;
  nextTierLabel?: string | null;
  nextTierRequirementHint?: string | null;
  tierPolicy?: AffiliateTierPolicy | null;
  calculatedAt?: string;
  history?: AffiliatePerformanceHistoryItem[];
}

export interface AffiliateLeaderboardEntry {
  rank: number;
  affiliateId: string;
  displayName: string;
  tierCode: 'GOLD' | 'SILVER' | 'BRONZE' | string;
  tierLabel: string;
  tierBonusPercent: number;
  qualityRating?: number | null;
  ratingLabel: string;
  totalSubmissions: number;
  totalPlacements: number;
  submissionToHireRate?: number | null;
  isCurrentUser: boolean;
}

export interface AffiliateLeaderboardData {
  period: 'MONTH' | 'QUARTER' | 'YEAR' | string;
  periodStart: string;
  periodEnd: string;
  totalRankedAffiliates: number;
  currentUserEntry?: AffiliateLeaderboardEntry | null;
  items: AffiliateLeaderboardEntry[];
}
