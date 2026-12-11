import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp } from 'antd';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminDuplicateCaseDetailPage } from './AdminDuplicateCaseDetailPage';
import { adminIdentityClaimApi } from '@/services/api/mf02/adminIdentityClaimApi';
import { useAuthStore } from '@/stores/authStore';
import { UserRole } from '@/types/roles';
import type { AdminCandidateDuplicateDetail } from '@/types/api/mf02';

vi.mock('@/services/api/mf02/adminIdentityClaimApi', () => ({
  adminIdentityClaimApi: {
    getDuplicateCase: vi.fn(),
    getDuplicateCaseCvDownloadUrl: vi.fn(),
    previewMerge: vi.fn(),
    resolveDuplicateCase: vi.fn(),
  },
}));

const getDuplicateCaseMock = vi.mocked(adminIdentityClaimApi.getDuplicateCase);
const getDuplicateCaseCvDownloadUrlMock = vi.mocked(adminIdentityClaimApi.getDuplicateCaseCvDownloadUrl);
const previewMergeMock = vi.mocked(adminIdentityClaimApi.previewMerge);
const resolveDuplicateCaseMock = vi.mocked(adminIdentityClaimApi.resolveDuplicateCase);

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }),
});

const ListStub = () => {
  const location = useLocation();
  return <div>Danh sách nghi trùng: {location.pathname}{location.search}</div>;
};

const renderPage = (caseId = 'dup-1') => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <AntApp>
        <MemoryRouter initialEntries={[`/admin/candidate-identity-claims/duplicates/${caseId}`]}>
          <Routes>
            <Route path="/admin/candidate-identity-claims/duplicates/:caseId" element={<AdminDuplicateCaseDetailPage />} />
            <Route path="/admin/candidate-identity-claims" element={<ListStub />} />
          </Routes>
        </MemoryRouter>
      </AntApp>
    </QueryClientProvider>
  );
};

const baseDetail: AdminCandidateDuplicateDetail = {
  duplicateCaseId: 'dup-1',
  status: 'OPEN',
  riskLevel: 'HIGH',
  resolution: null,
  resolutionReason: null,
  candidateA: {
    candidateId: 'cand-later',
    fullName: 'Trương Hoàng Quí',
    maskedEmail: 'tr***@gmail.com',
    maskedPhone: '***3334',
    hasAccount: false,
    status: 'ACTIVE',
    createdAt: '2026-12-06T11:11:00Z',
  },
  candidateB: {
    candidateId: 'cand-earlier',
    fullName: 'Trương Hoàng Quí',
    maskedEmail: 'tr***@gmail.com',
    maskedPhone: '***3333',
    hasAccount: true,
    status: 'ACTIVE',
    createdAt: '2026-12-04T07:07:00Z',
  },
  canonicalCandidateId: null,
  job: {
    jobId: 'job-1',
    title: 'Kỹ Sư Phần Mềm/ Software Engineer v1',
    companyId: 'comp-1',
    companyName: 'HR Connect Demo Company 2',
  },
  signals: [
    {
      reasonCode: 'EXACT_CV_AND_NORMALIZED_NAME',
      detectorVersion: 'v1',
      score: 1,
      evidence: 'exact-binary-sha256',
      createdAt: '2026-12-06T11:11:05Z',
    },
  ],
  submissions: [
    {
      submissionId: 'sub-3',
      candidateId: 'cand-later',
      status: 'PENDING_IDENTITY_REVIEW',
      source: 'AFFILIATE',
      submittedAt: '2026-12-06T11:11:00Z',
      consentStatus: 'CONFIRMED',
      consentRespondedAt: '2026-12-06T11:11:30Z',
      applicationId: null,
      attributionId: null,
      affiliateId: 'aff-2',
      attributionStatus: null,
      commissionStatuses: [],
    },
    {
      submissionId: 'sub-2',
      candidateId: 'cand-earlier',
      status: 'BLOCKED_DUPLICATE',
      source: 'AFFILIATE',
      submittedAt: '2026-12-05T09:00:00Z',
      consentStatus: null,
      consentRespondedAt: null,
      applicationId: null,
      attributionId: null,
      affiliateId: 'aff-3',
      attributionStatus: null,
      commissionStatuses: [],
    },
    {
      submissionId: 'sub-1',
      candidateId: 'cand-earlier',
      status: 'ACCEPTED',
      source: 'AFFILIATE',
      submittedAt: '2026-12-04T07:07:00Z',
      consentStatus: 'CONFIRMED',
      consentRespondedAt: '2026-12-04T07:10:00Z',
      applicationId: 'app-1',
      attributionId: 'attr-1',
      affiliateId: 'aff-1',
      attributionStatus: 'ACTIVE',
      commissionStatuses: [],
    },
  ],
  createdAt: '2026-12-06T11:11:05Z',
  updatedAt: '2026-12-06T11:11:05Z',
  concurrencyToken: 'token-1',
};

describe('AdminDuplicateCaseDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      role: UserRole.ADMIN,
      user: {
        id: 'admin-1',
        name: 'Admin',
        email: 'admin@hrconnectvn.online',
        role: UserRole.ADMIN,
        roles: [UserRole.ADMIN],
        permissions: ['candidate_duplicate.view', 'candidate_duplicate.resolve'],
      },
    });

    getDuplicateCaseMock.mockResolvedValue(baseDetail);
    previewMergeMock.mockResolvedValue({
      duplicateCaseId: 'dup-1',
      recommendedCanonicalCandidateId: 'cand-earlier',
      sourceCandidateId: 'cand-later',
      recommendationReason: 'VERIFIED_ACCOUNT_OWNER',
      canMerge: true,
      collisions: [],
      financeBlockers: [],
      concurrencyToken: 'token-1',
    });
    getDuplicateCaseCvDownloadUrlMock.mockImplementation(async (_caseId, candidateId) => ({
      candidateId,
      cvId: `cv-${candidateId}`,
      fileName: candidateId === 'cand-earlier' ? 'cv-goc.pdf' : 'cv-nghi-trung.pdf',
      mimeType: 'application/pdf',
      downloadUrl: `https://storage.example/${candidateId}.pdf`,
      expiresAt: '2026-12-07T10:30:00Z',
    }));
  });

  it('renders 50/50 profile comparison, match/diff indicators, signals, and split submissions', async () => {
    renderPage();

    const primaryHeader = await screen.findByTestId('party-header-primary');
    const secondaryHeader = screen.getByTestId('party-header-secondary');
    expect(primaryHeader).toHaveTextContent('Hồ sơ gốc đề xuất (giữ lại)');
    expect(primaryHeader).toHaveTextContent('Đã có tài khoản');
    expect(secondaryHeader).toHaveTextContent('Hồ sơ nghi trùng (sẽ gộp)');
    expect(secondaryHeader).toHaveTextContent('Chưa có tài khoản');
    expect(
      Boolean(primaryHeader.compareDocumentPosition(secondaryHeader) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);

    expect(within(primaryHeader).queryByText('Trùng họ tên')).not.toBeInTheDocument();
    expect(within(primaryHeader).queryByText('Khớp')).not.toBeInTheDocument();
    expect(within(primaryHeader).queryByText('Khác')).not.toBeInTheDocument();
    expect(within(secondaryHeader).getByText('Trùng họ tên')).toBeInTheDocument();
    expect(within(secondaryHeader).getAllByText('Khớp')).toHaveLength(1);
    expect(within(secondaryHeader).getAllByText('Khác')).toHaveLength(2);
    expect(within(primaryHeader).getByText('Tạo sớm hơn')).toBeInTheDocument();
    expect(within(secondaryHeader).queryByText('Tạo sớm hơn')).not.toBeInTheDocument();
    expect(screen.getByText('Trùng khớp 100% file CV và Họ tên')).toBeInTheDocument();

    expect(screen.getByText('#1')).toBeInTheDocument();
    expect(screen.getByText('#2')).toBeInTheDocument();
    expect(screen.getByText('Đã chấp nhận')).toBeInTheDocument();
    expect(screen.getByText('Tạm giữ đối chiếu')).toBeInTheDocument();
    expect(screen.queryByText('Lượt nộp bị chặn')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {
        name: /Xem 1 lượt nộp trùng khác đã bị hệ thống chặn tự động/,
      })
    );
    expect(await screen.findByText('Trùng với Hồ sơ gốc')).toBeInTheDocument();
    expect(screen.getByText('Lượt nộp bị chặn')).toBeInTheDocument();
    expect(screen.getByText('Trùng Email/SĐT lúc nộp')).toBeInTheDocument();
  });

  it('places fullscreen button above CV panes, mounts portal overlay on document.body, and supports exit via Escape or button', async () => {
    renderPage();

    await waitFor(() => {
      expect(getDuplicateCaseCvDownloadUrlMock).toHaveBeenCalledWith('dup-1', 'cand-earlier');
      expect(getDuplicateCaseCvDownloadUrlMock).toHaveBeenCalledWith('dup-1', 'cand-later');
    });

    const pageHeader = screen.getByRole('banner');
    expect(within(pageHeader).queryByRole('button', { name: 'Toàn màn hình 2 CV' })).not.toBeInTheDocument();

    const cvSection = screen.getByRole('region', { name: 'So sánh CV song song trực tiếp' });
    const reloadBothCvsButton = within(cvSection).getByRole('button', { name: 'Tải lại 2 CV' });
    const fullscreenButton = within(cvSection).getByRole('button', { name: 'Toàn màn hình 2 CV' });

    const leftFrame = await within(cvSection).findByTitle('CV của Trương Hoàng Quí (CV Hồ sơ gốc)');
    const rightFrame = await within(cvSection).findByTitle('CV của Trương Hoàng Quí (CV Hồ sơ nghi trùng)');
    expect(leftFrame).toHaveAttribute(
      'src',
      'https://storage.example/cand-earlier.pdf#toolbar=0&navpanes=0&scrollbar=1&view=FitH'
    );
    expect(rightFrame).toHaveAttribute(
      'src',
      'https://storage.example/cand-later.pdf#toolbar=0&navpanes=0&scrollbar=1&view=FitH'
    );

    await waitFor(() => expect(reloadBothCvsButton).toBeEnabled());
    getDuplicateCaseCvDownloadUrlMock.mockClear();
    fireEvent.click(reloadBothCvsButton);
    await waitFor(() => {
      expect(getDuplicateCaseCvDownloadUrlMock).toHaveBeenCalledWith('dup-1', 'cand-earlier');
      expect(getDuplicateCaseCvDownloadUrlMock).toHaveBeenCalledWith('dup-1', 'cand-later');
    });

    const leftLink = within(cvSection).getByRole('link', {
      name: /Mở tab mới CV của Trương Hoàng Quí \(CV Hồ sơ gốc\)/,
    });
    const rightLink = within(cvSection).getByRole('link', {
      name: /Mở tab mới CV của Trương Hoàng Quí \(CV Hồ sơ nghi trùng\)/,
    });
    expect(leftLink).toHaveAttribute('href', 'https://storage.example/cand-earlier.pdf');
    expect(rightLink).toHaveAttribute('href', 'https://storage.example/cand-later.pdf');

    // Open Portal Fullscreen directly on document.body (escapes AdminLayout transform containing block)
    fireEvent.click(fullscreenButton);
    const overlay = screen.getByTestId('cv-fullscreen-overlay');
    expect(overlay).toHaveAttribute('role', 'dialog');
    expect(overlay).toHaveAttribute('aria-modal', 'true');
    expect(overlay.parentElement).toBe(document.body);
    expect(document.body.style.overflow).toBe('hidden');

    // No duplicate CV iframes rendered inline while portal is active
    expect(screen.getAllByTestId('cv-pane-primary')).toHaveLength(1);
    expect(screen.getAllByTestId('cv-pane-secondary')).toHaveLength(1);
    expect(within(overlay).getByTitle('CV của Trương Hoàng Quí (CV Hồ sơ gốc)')).toBeInTheDocument();
    expect(within(overlay).getByTitle('CV của Trương Hoàng Quí (CV Hồ sơ nghi trùng)')).toBeInTheDocument();

    const overlayLeftPane = within(overlay).getByTestId('cv-pane-primary');
    fireEvent.click(within(overlayLeftPane).getByRole('button', { name: 'Phóng rộng' }));
    expect(within(overlay).queryByTestId('cv-pane-secondary')).not.toBeInTheDocument();
    fireEvent.click(within(overlayLeftPane).getByRole('button', { name: 'Về 2 cột' }));
    expect(within(overlay).getByTestId('cv-pane-secondary')).toBeInTheDocument();

    // Exit fullscreen via Escape key
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('cv-fullscreen-overlay')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
    expect(within(cvSection).getByTitle('CV của Trương Hoàng Quí (CV Hồ sơ gốc)')).toBeInTheDocument();

    // Open again and exit via button
    fireEvent.click(within(cvSection).getByRole('button', { name: 'Toàn màn hình 2 CV' }));
    expect(screen.getByTestId('cv-fullscreen-overlay')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thoát toàn màn hình' }));
    expect(screen.queryByTestId('cv-fullscreen-overlay')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
  });

  it('shows non-PDF fallback link without rendering iframe for docx attachments', async () => {
    getDuplicateCaseCvDownloadUrlMock.mockImplementation(async (_caseId, candidateId) => ({
      candidateId,
      cvId: `cv-${candidateId}`,
      fileName: candidateId === 'cand-earlier' ? 'cv-goc.docx' : 'cv-nghi-trung.pdf',
      mimeType:
        candidateId === 'cand-earlier'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf',
      downloadUrl: `https://storage.example/${candidateId}`,
      expiresAt: '2026-12-07T10:30:00Z',
    }));

    renderPage();

    const leftPane = await screen.findByTestId('cv-pane-primary');
    const downloadLink = await within(leftPane).findByRole('link', { name: /Mở \/ Tải tệp CV/ });
    expect(within(leftPane).getAllByText('cv-goc.docx').length).toBeGreaterThanOrEqual(1);
    expect(within(leftPane).queryByTitle(/CV của Trương Hoàng Quí/)).not.toBeInTheDocument();
    expect(downloadLink).toHaveAttribute('href', 'https://storage.example/cand-earlier');

    expect(screen.getByTitle('CV của Trương Hoàng Quí (CV Hồ sơ nghi trùng)')).toBeInTheDocument();
  });

  it('validates reason inline, supports quick-fill chips, and submits resolveDuplicateCase', async () => {
    resolveDuplicateCaseMock.mockResolvedValue({
      duplicateCaseId: 'dup-1',
      status: 'MERGED',
      resolution: 'MERGE',
      canonicalCandidateId: 'cand-earlier',
      sourceCandidateId: 'cand-later',
      pendingFinalizationSubmissionIds: [],
      finalizationResults: [],
      concurrencyToken: 'token-2',
      idempotentReplay: false,
    });

    renderPage();

    const mergeButton = await screen.findByRole('button', { name: 'Hợp nhất về hồ sơ gốc' });
    fireEvent.click(mergeButton);

    expect(await screen.findByRole('alert')).toHaveTextContent(/tối thiểu 10 ký tự/i);
    expect(resolveDuplicateCaseMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Trùng CV & họ tên' }));
    const reasonInput = screen.getByLabelText(/Lý do xử lý/i) as HTMLTextAreaElement;
    expect(reasonInput.value).toContain('Đã đối chiếu trùng 100% file CV và họ tên');

    fireEvent.click(mergeButton);
    await waitFor(() =>
      expect(resolveDuplicateCaseMock).toHaveBeenCalledWith('dup-1', {
        decision: 'MERGE',
        reason: 'Đã đối chiếu trùng 100% file CV và họ tên, xác nhận cùng ứng viên nên hợp nhất về hồ sơ gốc.',
        concurrencyToken: 'token-1',
        idempotencyKey: 'admin-duplicate-merge:dup-1:token-1',
      })
    );
  });

  it('navigates back to duplicate cases list and blocks API access without permission', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Quay lại danh sách/ }));
    expect(
      await screen.findByText('Danh sách nghi trùng: /admin/candidate-identity-claims?tab=duplicates')
    ).toBeInTheDocument();

    vi.clearAllMocks();
    useAuthStore.setState((state) => ({
      ...state,
      user: state.user ? { ...state.user, permissions: [] } : null,
    }));

    renderPage();
    expect(screen.getByText('Bạn không có quyền xem chi tiết hồ sơ nghi trùng.')).toBeInTheDocument();
    await waitFor(() => expect(getDuplicateCaseMock).not.toHaveBeenCalled());
  });
});
