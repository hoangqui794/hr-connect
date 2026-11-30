import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminIdentityClaimsPage } from './AdminIdentityClaimsPage';
import { adminIdentityClaimApi } from '@/services/api/mf02/adminIdentityClaimApi';
import { useAuthStore } from '@/stores/authStore';
import { UserRole } from '@/types/roles';

vi.mock('@/services/api/mf02/adminIdentityClaimApi', () => ({
  adminIdentityClaimApi: {
    list: vi.fn(),
    listDuplicateCases: vi.fn(),
    getDuplicateCase: vi.fn(),
    getDuplicateCaseCvDownloadUrl: vi.fn(),
    previewMerge: vi.fn(),
    resolveDuplicateCase: vi.fn(),
  },
}));

const listMock = vi.mocked(adminIdentityClaimApi.list);
const listDuplicateCasesMock = vi.mocked(adminIdentityClaimApi.listDuplicateCases);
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

const renderPage = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/admin/candidate-identity-claims']}>
        <Routes>
          <Route path="/admin/candidate-identity-claims" element={<AdminIdentityClaimsPage />} />
          <Route path="/admin/candidate-identity-claims/:claimId" element={<div>Trang chi tiết</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
};

describe('AdminIdentityClaimsPage', () => {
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
        permissions: ['candidate.identity.review'],
      },
    });
    listMock.mockResolvedValue({
      items: [{
        claimId: 'claim-1',
        requesterUserId: 'user-1',
        requesterCandidateId: 'candidate-1',
        targetCandidateId: 'candidate-2',
        maskedAssertedEmail: 'ol***@example.com',
        status: 'PENDING_ADMIN_REVIEW',
        reviewReason: null,
        requesterDisplayName: 'Nguyễn An',
        requesterPrimaryEmail: 'new@example.com',
        requesterCandidateName: 'Nguyễn An',
        targetCandidateName: 'Nguyễn An cũ',
        createdAt: '2026-10-09T09:00:00Z',
        verifiedAt: '2026-10-09T09:05:00Z',
        reviewedAt: null,
        reviewedBy: null,
      }],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    });
  });

  it('loads pending claims by default and opens the selected claim', async () => {
    renderPage();
    expect(await screen.findByText('ol***@example.com')).toBeInTheDocument();
    await waitFor(() => expect(listMock).toHaveBeenCalledWith(expect.objectContaining({
      status: 'PENDING_ADMIN_REVIEW', page: 1, pageSize: 20, sortBy: 'createdAt', sortDirection: 'desc',
    })));
    fireEvent.click(screen.getByText('ol***@example.com'));
    expect(await screen.findByText('Trang chi tiết')).toBeInTheDocument();
  });

  it('does not call the API without the review permission', async () => {
    useAuthStore.setState((state) => ({
      ...state,
      user: state.user ? { ...state.user, permissions: [] } : null,
    }));
    renderPage();
    expect(screen.getByText('Bạn không có quyền đối chiếu yêu cầu khôi phục danh tính Candidate.')).toBeInTheDocument();
    await waitFor(() => expect(listMock).not.toHaveBeenCalled());
  });

  it('switches to duplicate cases tab, previews merge, and resolves a case', async () => {
    useAuthStore.setState((state) => ({
      ...state,
      user: state.user
        ? {
            ...state.user,
            permissions: [
              'candidate.identity.review',
              'candidate_duplicate.view',
              'candidate_duplicate.resolve',
            ],
          }
        : null,
    }));

    listDuplicateCasesMock.mockResolvedValue({
      items: [
        {
          duplicateCaseId: 'dup-1',
          status: 'OPEN',
          riskLevel: 'HIGH',
          candidateA: {
            candidateId: 'cand-a',
            fullName: 'Lý Văn Mẫn',
            maskedEmail: 'cn***@tanpony.com',
            maskedPhone: '***9221',
            hasAccount: false,
            status: 'ACTIVE',
            createdAt: '2026-11-25T04:31:00Z',
          },
          candidateB: {
            candidateId: 'cand-b',
            fullName: 'Lý Văn Mẫn',
            maskedEmail: 'r9***@gmeenramy.com',
            maskedPhone: '***0012',
            hasAccount: false,
            status: 'ACTIVE',
            createdAt: '2026-11-25T04:32:00Z',
          },
          jobId: 'job-1',
          jobTitle: 'Kế toán Tổng hợp',
          companyId: 'comp-1',
          companyName: 'HR Connect Demo Company',
          createdAt: '2026-11-25T04:32:10Z',
          updatedAt: '2026-11-25T04:32:10Z',
          concurrencyToken: '11111111-1111-1111-1111-111111111111',
        },
      ],
      page: 1,
      pageSize: 20,
      totalCount: 1,
      totalPages: 1,
    });

    getDuplicateCaseMock.mockResolvedValue({
      duplicateCaseId: 'dup-1',
      status: 'OPEN',
      riskLevel: 'HIGH',
      resolution: null,
      resolutionReason: null,
      candidateA: {
        candidateId: 'cand-a',
        fullName: 'Lý Văn Mẫn',
        maskedEmail: 'cn***@tanpony.com',
        maskedPhone: '***9221',
        hasAccount: false,
        status: 'ACTIVE',
        createdAt: '2026-11-25T04:31:00Z',
      },
      candidateB: {
        candidateId: 'cand-b',
        fullName: 'Lý Văn Mẫn',
        maskedEmail: 'r9***@gmeenramy.com',
        maskedPhone: '***0012',
        hasAccount: false,
        status: 'ACTIVE',
        createdAt: '2026-11-25T04:32:00Z',
      },
      canonicalCandidateId: null,
      job: {
        jobId: 'job-1',
        title: 'Kế toán Tổng hợp',
        companyId: 'comp-1',
        companyName: 'HR Connect Demo Company',
      },
      signals: [
        {
          reasonCode: 'CV_CONTENT_SHA256_AND_NAME_MATCH',
          detectorVersion: 'v1',
          score: 0.98,
          evidence: 'sha256=abc123; keyVersion=v1',
          createdAt: '2026-11-25T04:32:10Z',
        },
      ],
      submissions: [],
      createdAt: '2026-11-25T04:32:10Z',
      updatedAt: '2026-11-25T04:32:10Z',
      concurrencyToken: '11111111-1111-1111-1111-111111111111',
    });

    previewMergeMock.mockResolvedValue({
      duplicateCaseId: 'dup-1',
      recommendedCanonicalCandidateId: 'cand-a',
      sourceCandidateId: 'cand-b',
      recommendationReason: 'Ưu tiên hồ sơ tạo sớm hơn.',
      canMerge: true,
      collisions: [],
      financeBlockers: [],
      concurrencyToken: '11111111-1111-1111-1111-111111111111',
    });

    resolveDuplicateCaseMock.mockResolvedValue({
      duplicateCaseId: 'dup-1',
      status: 'MERGED',
      resolution: 'MERGE',
      canonicalCandidateId: 'cand-a',
      sourceCandidateId: 'cand-b',
      pendingFinalizationSubmissionIds: [],
      finalizationResults: [],
      concurrencyToken: '22222222-2222-2222-2222-222222222222',
      idempotentReplay: false,
    });

    renderPage();
    fireEvent.click(await screen.findByText('Hồ sơ nghi trùng'));
    expect(await screen.findByText('Kế toán Tổng hợp')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Kế toán Tổng hợp'));
    expect(await screen.findByText('Trùng nội dung file CV (SHA-256) và Họ tên')).toBeInTheDocument();
    expect(await screen.findByText('Ưu tiên hồ sơ tạo sớm hơn.')).toBeInTheDocument();

    const reasonInput = screen.getByLabelText(/Lý do xử lý/i);
    fireEvent.change(reasonInput, {
      target: { value: 'Xác nhận trùng SHA-256 CV và họ tên, gộp về hồ sơ gốc.' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Hợp nhất về hồ sơ gốc' }));

    await waitFor(() =>
      expect(resolveDuplicateCaseMock).toHaveBeenCalledWith('dup-1', {
        decision: 'MERGE',
        reason: 'Xác nhận trùng SHA-256 CV và họ tên, gộp về hồ sơ gốc.',
        concurrencyToken: '11111111-1111-1111-1111-111111111111',
        idempotencyKey: 'admin-duplicate-merge:dup-1:11111111-1111-1111-1111-111111111111',
      })
    );
  });

  it('orders canonical/earlier profile first and clarifies chronological blocked submissions', async () => {
    useAuthStore.setState((state) => ({
      ...state,
      user: state.user
        ? {
            ...state.user,
            permissions: [
              'candidate.identity.review',
              'candidate_duplicate.view',
              'candidate_duplicate.resolve',
            ],
          }
        : null,
    }));

    const candidateLater = {
      candidateId: 'cand-a',
      fullName: 'Khúc Ngọc Sơn',
      maskedEmail: 'so***@gmail.com',
      maskedPhone: '***4445',
      hasAccount: false,
      status: 'ACTIVE',
      createdAt: '2026-11-30T14:12:00Z',
    };
    const candidateEarlier = {
      candidateId: 'cand-b',
      fullName: 'Khúc Ngọc Sơn',
      maskedEmail: 'se***@gmail.com',
      maskedPhone: '***4444',
      hasAccount: false,
      status: 'ACTIVE',
      createdAt: '2026-11-30T14:11:00Z',
    };

    listDuplicateCasesMock.mockResolvedValue({
      items: [
        {
          duplicateCaseId: 'dup-order',
          status: 'OPEN',
          riskLevel: 'HIGH',
          candidateA: candidateLater,
          candidateB: candidateEarlier,
          jobId: 'job-1',
          jobTitle: 'Backend Developer',
          companyId: 'comp-1',
          companyName: 'HR Connect',
          createdAt: '2026-11-30T14:12:30Z',
          updatedAt: '2026-11-30T14:12:30Z',
          concurrencyToken: '33333333-3333-3333-3333-333333333333',
        },
      ],
      page: 1,
      pageSize: 20,
      totalCount: 1,
      totalPages: 1,
    });

    getDuplicateCaseMock.mockResolvedValue({
      duplicateCaseId: 'dup-order',
      status: 'OPEN',
      riskLevel: 'HIGH',
      resolution: null,
      resolutionReason: null,
      candidateA: candidateLater,
      candidateB: candidateEarlier,
      canonicalCandidateId: null,
      job: {
        jobId: 'job-1',
        title: 'Backend Developer',
        companyId: 'comp-1',
        companyName: 'HR Connect',
      },
      signals: [
        {
          reasonCode: 'EXACT_CV_AND_NORMALIZED_NAME',
          detectorVersion: 'v1',
          score: 1,
          evidence: 'exact-binary-sha256',
          createdAt: '2026-11-30T14:12:30Z',
        },
      ],
      submissions: [
        {
          submissionId: 'sub-3',
          candidateId: 'cand-a',
          status: 'PENDING_CONSENT',
          source: 'AFFILIATE',
          submittedAt: '2026-11-30T14:12:30Z',
          consentStatus: 'PENDING',
          consentRespondedAt: null,
          applicationId: null,
          attributionId: null,
          affiliateId: 'aff-2',
          attributionStatus: null,
          commissionStatuses: [],
        },
        {
          submissionId: 'sub-2',
          candidateId: 'cand-b',
          status: 'BLOCKED_DUPLICATE',
          source: 'AFFILIATE',
          submittedAt: '2026-11-30T14:12:00Z',
          consentStatus: null,
          consentRespondedAt: null,
          applicationId: null,
          attributionId: null,
          affiliateId: 'aff-2',
          attributionStatus: null,
          commissionStatuses: [],
        },
        {
          submissionId: 'sub-1',
          candidateId: 'cand-b',
          status: 'ACCEPTED',
          source: 'AFFILIATE',
          submittedAt: '2026-11-30T14:11:00Z',
          consentStatus: 'CONFIRMED',
          consentRespondedAt: '2026-11-30T14:11:30Z',
          applicationId: 'app-1',
          attributionId: 'attr-1',
          affiliateId: 'aff-1',
          attributionStatus: 'ACTIVE',
          commissionStatuses: [],
        },
      ],
      createdAt: '2026-11-30T14:12:30Z',
      updatedAt: '2026-11-30T14:12:30Z',
      concurrencyToken: '33333333-3333-3333-3333-333333333333',
    });

    previewMergeMock.mockResolvedValue({
      duplicateCaseId: 'dup-order',
      recommendedCanonicalCandidateId: 'cand-b',
      sourceCandidateId: 'cand-a',
      recommendationReason: 'EARLIEST_CANDIDATE_RECORD',
      canMerge: true,
      collisions: [],
      financeBlockers: [],
      concurrencyToken: '33333333-3333-3333-3333-333333333333',
    });

    renderPage();
    fireEvent.click(await screen.findByText('Hồ sơ nghi trùng'));
    fireEvent.click(await screen.findByText('Backend Developer'));

    const canonicalTag = await screen.findByText('Hồ sơ gốc đề xuất (giữ lại)');
    const duplicateTag = await screen.findByText('Hồ sơ nghi trùng (sẽ gộp)');
    expect(
      Boolean(canonicalTag.compareDocumentPosition(duplicateTag) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('se***@gmail.com');
    expect(dialog).toHaveTextContent('so***@gmail.com');

    const acceptedStatus = screen.getByText('Đã chấp nhận');
    const pendingStatus = screen.getAllByText('Chờ xác nhận')[0];
    expect(
      Boolean(acceptedStatus.compareDocumentPosition(pendingStatus) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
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

  it('shows inline validation when reason is empty and supports quick-fill chips', async () => {
    useAuthStore.setState((state) => ({
      ...state,
      user: state.user
        ? {
            ...state.user,
            permissions: [
              'candidate.identity.review',
              'candidate_duplicate.view',
              'candidate_duplicate.resolve',
            ],
          }
        : null,
    }));

    listDuplicateCasesMock.mockResolvedValue({
      items: [
        {
          duplicateCaseId: 'dup-val',
          status: 'OPEN',
          riskLevel: 'HIGH',
          candidateA: {
            candidateId: 'cand-a',
            fullName: 'Nguyễn Văn An',
            maskedEmail: 'an***@gmail.com',
            maskedPhone: '***1111',
            hasAccount: false,
            status: 'ACTIVE',
            createdAt: '2026-11-30T10:00:00Z',
          },
          candidateB: {
            candidateId: 'cand-b',
            fullName: 'Nguyễn Văn An',
            maskedEmail: 'an2***@gmail.com',
            maskedPhone: '***2222',
            hasAccount: false,
            status: 'ACTIVE',
            createdAt: '2026-11-30T10:05:00Z',
          },
          jobId: 'job-2',
          jobTitle: 'Frontend Engineer',
          companyId: 'comp-1',
          companyName: 'HR Connect',
          createdAt: '2026-11-30T10:06:00Z',
          updatedAt: '2026-11-30T10:06:00Z',
          concurrencyToken: '44444444-4444-4444-4444-444444444444',
        },
      ],
      page: 1,
      pageSize: 20,
      totalCount: 1,
      totalPages: 1,
    });

    getDuplicateCaseMock.mockResolvedValue({
      duplicateCaseId: 'dup-val',
      status: 'OPEN',
      riskLevel: 'HIGH',
      resolution: null,
      resolutionReason: null,
      candidateA: {
        candidateId: 'cand-a',
        fullName: 'Nguyễn Văn An',
        maskedEmail: 'an***@gmail.com',
        maskedPhone: '***1111',
        hasAccount: false,
        status: 'ACTIVE',
        createdAt: '2026-11-30T10:00:00Z',
      },
      candidateB: {
        candidateId: 'cand-b',
        fullName: 'Nguyễn Văn An',
        maskedEmail: 'an2***@gmail.com',
        maskedPhone: '***2222',
        hasAccount: false,
        status: 'ACTIVE',
        createdAt: '2026-11-30T10:05:00Z',
      },
      canonicalCandidateId: null,
      job: {
        jobId: 'job-2',
        title: 'Frontend Engineer',
        companyId: 'comp-1',
        companyName: 'HR Connect',
      },
      signals: [],
      submissions: [],
      createdAt: '2026-11-30T10:06:00Z',
      updatedAt: '2026-11-30T10:06:00Z',
      concurrencyToken: '44444444-4444-4444-4444-444444444444',
    });

    previewMergeMock.mockResolvedValue({
      duplicateCaseId: 'dup-val',
      recommendedCanonicalCandidateId: 'cand-a',
      sourceCandidateId: 'cand-b',
      recommendationReason: 'EARLIEST_CANDIDATE_RECORD',
      canMerge: true,
      collisions: [],
      financeBlockers: [],
      concurrencyToken: '44444444-4444-4444-4444-444444444444',
    });

    resolveDuplicateCaseMock.mockResolvedValue({
      duplicateCaseId: 'dup-val',
      status: 'MERGED',
      resolution: 'MERGE',
      canonicalCandidateId: 'cand-a',
      sourceCandidateId: 'cand-b',
      pendingFinalizationSubmissionIds: [],
      finalizationResults: [],
      concurrencyToken: '55555555-5555-5555-5555-555555555555',
      idempotentReplay: false,
    });

    renderPage();
    fireEvent.click(await screen.findByText('Hồ sơ nghi trùng'));
    fireEvent.click(await screen.findByText('Frontend Engineer'));

    const mergeButton = await screen.findByRole(
      'button',
      { name: 'Hợp nhất về hồ sơ gốc' },
      { timeout: 4000 }
    );
    fireEvent.click(mergeButton);

    expect(await screen.findByRole('alert')).toHaveTextContent(/tối thiểu 10 ký tự/i);
    expect(resolveDuplicateCaseMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Trùng CV & họ tên' }));
    const reasonInput = screen.getByLabelText(/Lý do xử lý/i) as HTMLTextAreaElement;
    expect(reasonInput.value).toContain('Đã đối chiếu trùng 100% file CV và họ tên');

    fireEvent.click(mergeButton);
    await waitFor(() =>
      expect(resolveDuplicateCaseMock).toHaveBeenCalledWith('dup-val', {
        decision: 'MERGE',
        reason: 'Đã đối chiếu trùng 100% file CV và họ tên, xác nhận cùng ứng viên nên hợp nhất về hồ sơ gốc.',
        concurrencyToken: '44444444-4444-4444-4444-444444444444',
        idempotencyKey: 'admin-duplicate-merge:dup-val:44444444-4444-4444-4444-444444444444',
      })
    );
  });

  it('opens signed CV preview for each profile inside duplicate case drawer', async () => {
    useAuthStore.setState((state) => ({
      ...state,
      user: state.user
        ? {
            ...state.user,
            permissions: ['candidate.identity.review', 'candidate_duplicate.view'],
          }
        : null,
    }));

    const candidateLater = {
      candidateId: 'cand-later',
      fullName: 'Khúc Ngọc Sơn',
      maskedEmail: 'so***@gmail.com',
      maskedPhone: '***4445',
      hasAccount: false,
      status: 'ACTIVE',
      createdAt: '2026-11-30T14:12:00Z',
    };
    const candidateEarlier = {
      candidateId: 'cand-earlier',
      fullName: 'Khúc Ngọc Sơn',
      maskedEmail: 'se***@gmail.com',
      maskedPhone: '***4444',
      hasAccount: false,
      status: 'ACTIVE',
      createdAt: '2026-11-30T14:11:00Z',
    };

    listDuplicateCasesMock.mockResolvedValue({
      items: [
        {
          duplicateCaseId: 'dup-cv',
          status: 'OPEN',
          riskLevel: 'HIGH',
          candidateA: candidateLater,
          candidateB: candidateEarlier,
          jobId: 'job-cv',
          jobTitle: 'QA Engineer',
          companyId: 'comp-1',
          companyName: 'HR Connect',
          createdAt: '2026-11-30T14:12:30Z',
          updatedAt: '2026-11-30T14:12:30Z',
          concurrencyToken: '66666666-6666-6666-6666-666666666666',
        },
      ],
      page: 1,
      pageSize: 20,
      totalCount: 1,
      totalPages: 1,
    });

    getDuplicateCaseMock.mockResolvedValue({
      duplicateCaseId: 'dup-cv',
      status: 'OPEN',
      riskLevel: 'HIGH',
      resolution: null,
      resolutionReason: null,
      candidateA: candidateLater,
      candidateB: candidateEarlier,
      canonicalCandidateId: null,
      job: {
        jobId: 'job-cv',
        title: 'QA Engineer',
        companyId: 'comp-1',
        companyName: 'HR Connect',
      },
      signals: [],
      submissions: [],
      createdAt: '2026-11-30T14:12:30Z',
      updatedAt: '2026-11-30T14:12:30Z',
      concurrencyToken: '66666666-6666-6666-6666-666666666666',
    });

    getDuplicateCaseCvDownloadUrlMock
      .mockResolvedValueOnce({
        candidateId: 'cand-earlier',
        cvId: 'cv-1',
        fileName: 'cv-earlier.pdf',
        mimeType: 'application/pdf',
        downloadUrl: 'https://storage.example/cv-earlier.pdf',
        expiresAt: '2026-11-30T14:20:00Z',
      })
      .mockResolvedValueOnce({
        candidateId: 'cand-later',
        cvId: 'cv-2',
        fileName: 'cv-later.pdf',
        mimeType: 'application/pdf',
        downloadUrl: 'https://storage.example/cv-later.pdf',
        expiresAt: '2026-11-30T14:20:00Z',
      });

    const previewWindow = {
      opener: {} as unknown,
      location: { href: '' },
      close: vi.fn(),
    };
    const originalOpen = window.open;
    window.open = vi.fn(() => previewWindow as unknown as Window);

    try {
      renderPage();
      fireEvent.click(await screen.findByText('Hồ sơ nghi trùng'));
      fireEvent.click(await screen.findByText('QA Engineer'));

      const viewPrimaryCvButton = await screen.findByRole(
        'button',
        { name: /Xem CV của Khúc Ngọc Sơn \(se\*\*\*@gmail\.com\)/ },
        { timeout: 4000 }
      );
      fireEvent.click(viewPrimaryCvButton);

      await waitFor(() =>
        expect(getDuplicateCaseCvDownloadUrlMock).toHaveBeenCalledWith('dup-cv', 'cand-earlier')
      );
      await waitFor(() =>
        expect(previewWindow.location.href).toBe('https://storage.example/cv-earlier.pdf')
      );

      const viewSecondaryCvButton = screen.getByRole('button', {
        name: /Xem CV của Khúc Ngọc Sơn \(so\*\*\*@gmail\.com\)/,
      });
      fireEvent.click(viewSecondaryCvButton);

      await waitFor(() =>
        expect(getDuplicateCaseCvDownloadUrlMock).toHaveBeenCalledWith('dup-cv', 'cand-later')
      );
      await waitFor(() =>
        expect(previewWindow.location.href).toBe('https://storage.example/cv-later.pdf')
      );
    } finally {
      window.open = originalOpen;
    }
  });
});
