/**
 * @file JobFormPage.tsx
 * @description MF-01 · Client Company — create (POST /jobs) or edit (PUT /jobs/{id}) a job.
 * Form structured into 4 Ant Design Steps:
 *   Step 1: Chọn dịch vụ (Card selection with short description and read-only fee rule)
 *   Step 2: Mô tả công việc (Shared JD: title, quantity, desc, benefits, requirements, skills, salary, deadline)
 *   Step 3: Nhu cầu và chi phí (Dynamic by service: CV_APPLICATION posting packages; CV_SOURCING cvCount + proposed fee; HEADHUNT_COD proposed terms)
 *   Step 4: Xem lại và gửi duyệt (JD summary + "Về chi phí" summary + action buttons)
 *
 * Rules:
 *   - Changing service in Step 1 after entering Step 3 triggers a confirm modal and clears old Step 3 data.
 *   - Proposed fee fields in Step 3 are strictly optional; blank fields still allow submission.
 *   - Submitted payload bundles proposed terms into `proposedTerms` (null if all blank).
 *   - Sticky side rail with completion progress and candidate preview is preserved.
 */
import '@/features/admin-console/admin-console.css';
import React, { useEffect, useMemo, useRef, useState } from 'react';

const FONT = "font-['Be_Vietnam_Pro',system-ui,sans-serif]";

interface NumericComboInputProps {
  value?: number | null;
  onChange?: (value: number | undefined) => void;
  options: Array<{ value: number; label: string }>;
  placeholder?: string;
  allowDecimal?: boolean;
  allowClear?: boolean;
}

const NumericComboInput: React.FC<NumericComboInputProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Chọn hoặc nhập',
  allowDecimal = false,
  allowClear = true,
}) => {
  const [text, setText] = useState<string>(value != null ? String(value) : '');

  useEffect(() => {
    const next = value != null ? String(value) : '';
    const parsedCurrent = Number(text.replace(',', '.'));
    if (value == null) {
      if (text !== '') setText('');
    } else if (!Number.isFinite(parsedCurrent) || parsedCurrent !== value) {
      setText(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const autoOptions = useMemo(
    () => options.map((o) => ({ value: String(o.value), label: o.label })),
    [options]
  );

  const handleChange = (raw: string) => {
    const normalized = allowDecimal ? raw.replace(',', '.') : raw;
    const regex = allowDecimal ? /^\d*\.?\d*$/ : /^\d*$/;
    if (!regex.test(normalized)) return;
    setText(normalized);
    if (normalized === '' || normalized === '.') {
      onChange?.(undefined);
      return;
    }
    const num = Number(normalized);
    if (Number.isFinite(num)) {
      onChange?.(num);
    }
  };

  return (
    <AutoComplete
      size="large"
      className="w-full"
      allowClear={allowClear}
      value={text}
      options={autoOptions}
      placeholder={placeholder}
      onChange={handleChange}
      onSelect={(val) => {
        setText(val);
        const num = Number(val);
        onChange?.(Number.isFinite(num) ? num : undefined);
      }}
      onClear={() => {
        setText('');
        onChange?.(undefined);
      }}
    />
  );
};
import { useNavigate, useParams } from 'react-router-dom';
import axios from 'axios';
import dayjs from 'dayjs';
import {
  Alert,
  App as AntApp,
  AutoComplete,
  Badge,
  Button,
  DatePicker,
  Empty,
  Form,
  Input,
  InputNumber,
  Progress,
  Radio,
  Select,
  Skeleton,
  Steps,
  Switch,
  Tag,
} from 'antd';
import type { FormInstance } from 'antd';
import { CurrencyCodeSelect, currencyCodeRules } from '@/components/common/CurrencyCodeSelect';
import {
  AimOutlined,
  ArrowLeftOutlined,
  CheckCircleFilled,
  CheckCircleOutlined,
  CheckOutlined,
  DeleteOutlined,
  EditOutlined,
  EnvironmentOutlined,
  ExclamationCircleOutlined,
  FileSearchOutlined,
  InfoCircleOutlined,
  PlusOutlined,
  ProfileOutlined,
  TeamOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import type {
  EmploymentType,
  Job,
  JobRequirementType,
  JobTemplate,
  JobUpsertInput,
  ProposedTerms,
  ServiceType,
  ServiceTypeCode,
} from '@/types/api/jobs';
import { getApiErrorMessage } from '@/services/apiClient';
import { jobsApi } from '@/services/api/jobsApi';
import { useJobDetail, useJobMutations, usePostingEligibility, usePostingPackages, useServiceTypes } from './useJobQueries';
import {
  EMPLOYMENT_TYPE_LABEL,
  SERVICE_TYPE_LABEL,
  REQUIREMENT_CATEGORY_OPTIONS,
  clientActions,
  JOB_STATUS,
  formatMultilineText,
  formatSalary,
} from './jobDisplay';
import { PageHero } from '@/features/admin-console/ui';
import { JobTemplatePicker } from './JobTemplatePicker';
import { RichTextEditor, renderFormattedMultilineText } from './RichTextEditor';
import {
  EXPERIENCE_YEAR_OPTIONS,
  HEADHUNT_FEE_OPTIONS,
  JOB_EXPERIENCE_SELECT_OPTIONS,
  PRESET_EXPERIENCE_VALUES,
  LOCATION_OPTIONS,
  PAYMENT_DUE_DAY_OPTIONS,
  WARRANTY_DAY_OPTIONS,
  SALARY_RANGE_CUSTOM,
  SALARY_RANGE_PRESETS,
  WORKING_TIME_OPTIONS,
  WORK_MODE_OPTIONS,
  WORK_MODE_LABEL,
  detectWorkMode,
  type WorkMode,
  salaryRangeOf,
} from './jobFormOptions';

/** What the Client can do instead when the job can no longer be edited. */
const LOCKED_JOB_NEXT_STEP: Partial<Record<string, string>> = {
  PENDING_REVIEW: 'HR Connect đang duyệt tin. Nếu cần sửa nội dung, hãy liên hệ HR Connect.',
  PENDING_APPROVAL: 'HR Connect đang duyệt tin. Nếu cần sửa nội dung, hãy liên hệ HR Connect.',
  PENDING_AGREEMENT: 'Tin đã được duyệt và đang chờ ký hợp đồng. Muốn đổi điều khoản, vào Hợp đồng dịch vụ và bấm Yêu cầu điều chỉnh.',
  PENDING_PAYMENT: 'Tin đang chờ thanh toán hoặc đặt cọc. Hoàn tất thanh toán ở trang Tin tuyển dụng để công bố tin.',
  ACTIVE: 'Tin đang tuyển. Bạn có thể tạm dừng hoặc đóng tin ở trang Tin tuyển dụng; muốn đổi nội dung, hãy tạo tin mới.',
  PAUSED: 'Tin đang tạm dừng. Bạn có thể mở lại hoặc đóng tin ở trang Tin tuyển dụng; muốn đổi nội dung, hãy tạo tin mới.',
  CLOSED: 'Tin đã đóng. Muốn tuyển tiếp, hãy tạo tin mới (có thể dùng mẫu JD để điền nhanh).',
};

interface ExperienceSelectInputProps {
  value?: number | null;
  onChange?: (val: number | null) => void;
  disabled?: boolean;
}

const ExperienceSelectInput: React.FC<ExperienceSelectInputProps> = ({ value, onChange, disabled }) => {
  const isCustomValue = value != null && !PRESET_EXPERIENCE_VALUES.includes(value);
  const [isCustomMode, setIsCustomMode] = useState<boolean>(isCustomValue);

  useEffect(() => {
    if (value != null && !PRESET_EXPERIENCE_VALUES.includes(value)) {
      setIsCustomMode(true);
    }
  }, [value]);

  const selectValue = isCustomMode ? 'custom' : (value ?? 0);

  const handleSelectChange = (val: number | 'custom') => {
    if (val === 'custom') {
      setIsCustomMode(true);
      if (value === 0 || value == null) {
        onChange?.(null);
      }
    } else {
      setIsCustomMode(false);
      onChange?.(val);
    }
  };

  return (
    <div className="space-y-2">
      <Select
        size="large"
        className="w-full"
        value={selectValue}
        onChange={handleSelectChange}
        disabled={disabled}
        options={JOB_EXPERIENCE_SELECT_OPTIONS.map((opt) => ({
          value: opt.value,
          label: opt.label,
        }))}
      />
      {isCustomMode && (
        <div className="flex items-center gap-2">
          <InputNumber
            size="large"
            min={0}
            max={50}
            step={0.5}
            precision={1}
            disabled={disabled}
            className="w-full"
            placeholder="Nhập số năm kinh nghiệm (VD: 0.5, 1.5, 2.5, 4...)"
            suffix="năm"
            value={value ?? undefined}
            onChange={(val) => onChange?.(val != null ? Number(val) : null)}
          />
        </div>
      )}
    </div>
  );
};

// ─── Interfaces & Constants ──────────────────────────────────────────────────

interface JobLocationsInputProps {
  value?: string;
  onChange?: (val: string) => void;
  disabled?: boolean;
  onMultipleChange?: (hasMultiple: boolean) => void;
}

const parseLocationParts = (val?: string): string[] => {
  if (!val || !val.trim()) return [''];
  const parts = val.split(/;\s*|\n+/).map((s) => s.trim()).filter(Boolean);
  return parts.length > 0 ? parts : [''];
};

const JobLocationsInput: React.FC<JobLocationsInputProps> = ({
  value,
  onChange,
  disabled,
  onMultipleChange,
}) => {
  const [locations, setLocations] = useState<string[]>(() => parseLocationParts(value));

  // Sync when value changes externally (e.g. template applied or initial load)
  useEffect(() => {
    const parsed = parseLocationParts(value);
    setLocations((prev) => {
      const currentJoined = prev.map((s) => s.trim()).filter(Boolean).join('; ');
      const newJoined = parsed.map((s) => s.trim()).filter(Boolean).join('; ');
      return currentJoined !== newJoined ? parsed : prev;
    });
  }, [value]);

  useEffect(() => {
    onMultipleChange?.(locations.length > 1);
  }, [locations.length, onMultipleChange]);

  const emit = (nextList: string[]) => {
    setLocations(nextList);
    const joined = nextList.map((s) => s.trim()).filter(Boolean).join('; ');
    onChange?.(joined);
  };

  const handleItemChange = (val: string, index: number) => {
    const next = [...locations];
    next[index] = val;
    emit(next);
  };

  const handleAdd = () => {
    if (locations.length >= 5) return;
    const next = [...locations, ''];
    emit(next);
  };

  const handleRemove = (index: number) => {
    if (locations.length <= 1) {
      emit(['']);
      return;
    }
    const next = locations.filter((_, i) => i !== index);
    emit(next);
  };

  const totalLength = locations.map((s) => s.trim()).filter(Boolean).join('; ').length;
  const isOverLimit = totalLength > 255;
  const isMultiple = locations.length > 1;

  if (!isMultiple) {
    return (
      <div className="space-y-2">
        <AutoComplete
          size="large"
          allowClear
          placeholder="Chọn tỉnh/thành hoặc nhập địa chỉ cụ thể"
          options={LOCATION_OPTIONS}
          value={locations[0] || ''}
          disabled={disabled}
          onChange={(val) => handleItemChange(val, 0)}
          filterOption={(inputValue, option) =>
            String(option?.label ?? option?.value ?? '')
              .toLowerCase()
              .includes(inputValue.toLowerCase())
          }
          className="w-full"
        >
          <Input size="large" suffix={<EnvironmentOutlined className="text-slate-400" />} />
        </AutoComplete>
        <div className="flex items-center justify-between">
          <Button
            type="dashed"
            size="small"
            icon={<PlusOutlined />}
            onClick={handleAdd}
            disabled={disabled}
            className="text-xs text-blue-600 border-dashed border-blue-300 hover:text-blue-700 hover:border-blue-500 font-medium h-7"
          >
            Thêm địa điểm làm việc khác
          </Button>
          {locations[0]?.trim() && (
            <span className={`text-[11.5px] ${locations[0].length > 255 ? 'text-rose-500 font-semibold' : 'text-slate-400'}`}>
              {locations[0].length}/255 ký tự
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-solid border-slate-200 bg-slate-50/70 p-3.5 sm:p-4">
      <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/80">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
            Danh sách địa điểm làm việc ({locations.length}/5)
          </span>
        </div>
        <span className={`text-xs ${isOverLimit ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
          Tổng độ dài: {totalLength}/255 ký tự
        </span>
      </div>

      <div className="space-y-2.5">
        {locations.map((loc, idx) => (
          <div key={idx} className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
            <span className="text-xs font-semibold text-slate-600 min-w-[95px] shrink-0">
              {idx === 0 ? 'Địa điểm 1 (Chính):' : `Địa điểm ${idx + 1}:`}
            </span>
            <div className="flex-1 flex items-center gap-2">
              <AutoComplete
                size="large"
                allowClear
                placeholder={
                  idx === 0
                    ? 'Ví dụ: TP. Hồ Chí Minh: 54B đường 18, P. Hiệp Bình...'
                    : `Địa điểm ${idx + 1} (VD: Hà Nội: 123 Cầu Giấy...)`
                }
                options={LOCATION_OPTIONS}
                value={loc}
                disabled={disabled}
                onChange={(val) => handleItemChange(val, idx)}
                filterOption={(inputValue, option) =>
                  String(option?.label ?? option?.value ?? '')
                    .toLowerCase()
                    .includes(inputValue.toLowerCase())
                }
                className="w-full"
              >
                <Input size="large" suffix={<EnvironmentOutlined className="text-slate-400" />} />
              </AutoComplete>
              <Button
                type="text"
                danger
                icon={<DeleteOutlined />}
                onClick={() => handleRemove(idx)}
                disabled={disabled}
                title="Xóa địa điểm này"
                className="shrink-0 text-slate-400 hover:text-rose-600 hover:bg-rose-50"
              />
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
        <Button
          type="dashed"
          size="small"
          icon={<PlusOutlined />}
          onClick={handleAdd}
          disabled={disabled || locations.length >= 5}
          className="text-xs text-blue-600 border-dashed border-blue-300 hover:text-blue-700 hover:border-blue-500 font-medium h-7"
        >
          Thêm địa điểm làm việc ({locations.length}/5)
        </Button>
        <span className="text-xs text-slate-400">
          Các địa điểm sẽ được phân tách tự động khi hiển thị cho ứng viên.
        </span>
      </div>
    </div>
  );
};

interface RequirementRow {
  requirementType: JobRequirementType;
  content: string;
  category?: string;
}

interface JobFormValues {
  // Step 1
  serviceTypeId: string;

  // Step 2 (Shared JD)
  title: string;
  quantity: number;
  employmentType?: EmploymentType;
  workMode?: WorkMode;
  location?: string;
  workingTime?: string;
  deadline?: string;
  minExperienceYears?: number | null;
  maxExperienceYears?: number | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  currencyCode: string;
  salaryNegotiable: boolean;
  salaryNote?: string;
  description?: string;
  benefits?: string;
  skills?: string[];
  requirements: RequirementRow[];

  // Step 3 (Dynamic)
  // CV_APPLICATION
  postingPackage?: string;

  // CV_SOURCING
  targetCandidateCount?: number | null;
  sourcingPricePerCv?: number | null;

  // HEADHUNT_COD
  feeMultiplier?: number | null;
  annualSalaryPercent?: number | null;
  warrantyDays?: number | null;
  paymentDueDays?: number | null;

  // Shared fee proposal note
  termsNote?: string;

  // MF-01 Template ID (if created/filled from a template)
  templateId?: string | null;
}

const EMPTY_VALUES: Partial<JobFormValues> = {
  quantity: 1,
  employmentType: 'FULL_TIME',
  workMode: 'ONSITE',
  currencyCode: 'VND',
  salaryNegotiable: false,
  postingPackage: 'STANDARD',
  requirements: [{ requirementType: 'MUST_HAVE', content: '' }],
  skills: [],
  templateId: undefined,
};

export interface PostingPackageInfo {
  key: string;
  name: string;
  price: number;
  priceText: string;
  days: number;
  maxCandidates: number;
  tag?: string;
  features: string[];
}


interface ServiceMeta {
  code: ServiceTypeCode;
  tag: string;
  color: string;
  icon: React.ReactNode;
  defaultTitle: string;
  defaultSummary: string;
  /** "Phù hợp khi" – who the model is for. */
  bestFor: string;
  /** What HR Connect does under this model (MF-02/MF-03 rules). */
  includes: string[];
  /** Who screens the applications (ScreeningPolicy). */
  screenedBy: string;
  /** Payment model, short and detailed (no hard-coded amounts: fees come from packages/agreements). */
  payTitle: string;
  payDetail: string;
}

const SERVICE_META: Record<ServiceTypeCode, ServiceMeta> = {
  CV_APPLICATION: {
    code: 'CV_APPLICATION',
    tag: 'Ứng viên tự nộp hồ sơ',
    color: 'blue',
    icon: <ProfileOutlined />,
    defaultTitle: 'Nhận hồ sơ ứng tuyển',
    defaultSummary: 'Đăng tin trên HR Connect, ứng viên chủ động nộp hồ sơ và doanh nghiệp tự sàng lọc.',
    bestFor: 'Vị trí cần nhiều hồ sơ và đội tuyển dụng nội bộ tự xử lý.',
    includes: [
      'Hiển thị tin trên trang việc làm công khai',
      'AI chấm điểm, xếp hạng mức độ phù hợp từng CV',
      'Quản lý ứng viên, phỏng vấn và offer trên một nơi',
    ],
    screenedBy: 'Doanh nghiệp tự sàng lọc',
    payTitle: 'Theo gói đăng tin',
    payDetail: 'Có gói miễn phí và gói trả phí; tin hiển thị sau khi HR Connect duyệt.',
  },
  CV_SOURCING: {
    code: 'CV_SOURCING',
    tag: 'Giao CV theo số lượng',
    color: 'purple',
    icon: <FileSearchOutlined />,
    defaultTitle: 'Tìm hồ sơ phù hợp',
    defaultSummary: 'HR Connect cùng mạng lưới cộng tác viên tìm và giao hồ sơ đã sàng lọc theo số lượng bạn đặt.',
    bestFor: 'Cần nhanh một số lượng CV đạt chuẩn mà không tự đi tìm.',
    includes: [
      'Cộng tác viên chủ động tìm ứng viên phù hợp',
      'HR Connect sàng lọc trước khi giao CV',
      'Chấp nhận hoặc từ chối từng CV trong thời hạn xem xét',
    ],
    screenedBy: 'HR Connect sàng lọc',
    payTitle: 'Đặt cọc, trả theo CV được nhận',
    payDetail: 'Đặt cọc sau khi ký thỏa thuận dịch vụ; quyết toán theo số CV bạn chấp nhận.',
  },
  HEADHUNT_COD: {
    code: 'HEADHUNT_COD',
    tag: 'Trả phí khi tuyển thành công',
    color: 'gold',
    icon: <AimOutlined />,
    defaultTitle: 'Tuyển dụng theo kết quả',
    defaultSummary: 'HR Connect tìm, sàng lọc và đề xuất ứng viên; bạn chỉ phỏng vấn và chọn người phù hợp.',
    bestFor: 'Vị trí quan trọng, khó tuyển hoặc cấp quản lý.',
    includes: [
      'Mạng lưới Affiliate tìm và tiếp cận ứng viên theo yêu cầu',
      'HR Connect sàng lọc, chỉ gửi danh sách đã chọn',
      'Bảo hành, tuyển thay thế miễn phí nếu ứng viên nghỉ sớm',
    ],
    screenedBy: 'HR Connect sàng lọc',
    payTitle: 'Chỉ trả khi ứng viên đi làm',
    payDetail: 'Phí theo hệ số × lương gross tháng, ghi trong thỏa thuận dịch vụ đã ký.',
  },
};

const SKILL_CATEGORY = 'SKILL';
const isSkillTag = (r: { requirementType: string; category: string | null }) =>
  r.category === SKILL_CATEGORY;

const trimOrNull = (v?: string | null) => (v && v.trim() ? v.trim() : null);

const money = (v?: number | null) => (v == null ? null : Number(v).toLocaleString('vi-VN'));

const salaryText = (v: Partial<JobFormValues>) => {
  const unit = v.currencyCode === 'USD' ? 'USD' : '₫';
  const lo = money(v.salaryMin);
  const hi = money(v.salaryMax);
  if (lo && hi) return `${lo} – ${hi} ${unit}`;
  if (lo) return `Từ ${lo} ${unit}`;
  if (hi) return `Đến ${hi} ${unit}`;
  return v.salaryNegotiable ? 'Thỏa thuận' : 'Chưa nhập lương';
};

const moneyInputProps = {
  min: 0,
  step: 1000000,
  className: 'w-full',
  formatter: (v?: number | string) => (v ? Number(v).toLocaleString('vi-VN') : ''),
  parser: (v?: string) => {
    const cleaned = (v ?? '').replace(/\D/g, '');
    return cleaned ? Number(cleaned) : (undefined as unknown as number);
  },
};

const hasStep3Data = (values: Partial<JobFormValues>, code?: ServiceTypeCode): boolean => {
  if (!code) return false;
  if (code === 'CV_APPLICATION') {
    return Boolean(values.postingPackage && values.postingPackage !== 'STANDARD');
  }
  if (code === 'CV_SOURCING') {
    return Boolean(
      (values.targetCandidateCount != null && values.targetCandidateCount > 0) ||
      (values.sourcingPricePerCv != null && values.sourcingPricePerCv > 0) ||
      Boolean(values.termsNote && values.termsNote.trim())
    );
  }
  if (code === 'HEADHUNT_COD') {
    return Boolean(
      (values.feeMultiplier != null && values.feeMultiplier > 0) ||
      (values.warrantyDays != null && values.warrantyDays > 0) ||
      (values.paymentDueDays != null && values.paymentDueDays > 0) ||
      Boolean(values.termsNote && values.termsNote.trim())
    );
  }
  return false;
};

// detectWorkMode imported from jobFormOptions

const toFormValues = (job: Job): JobFormValues => {
  const proposed = job.proposedTerms as ProposedTerms | undefined;

  let annualSalaryPercent: number | undefined;
  if (proposed?.feeMultiplier != null) {
    annualSalaryPercent = Number(((proposed.feeMultiplier / 12) * 100).toFixed(1));
  } else if ((job as any).feeMultiplier != null) {
    annualSalaryPercent = Number((((job as any).feeMultiplier / 12) * 100).toFixed(1));
  }

  return {
    serviceTypeId: job.serviceTypeId,
    title: job.title || '',
    employmentType: job.employmentType ?? undefined,
    workMode: detectWorkMode(job),
    location: job.location ?? undefined,
    workingTime: job.workingTime ?? undefined,
    deadline: job.applicationDeadline ? dayjs(job.applicationDeadline).format('YYYY-MM-DD') : undefined,
    quantity: job.quantity ?? 1,
    minExperienceYears: job.minExperienceYears,
    maxExperienceYears: job.maxExperienceYears,
    salaryMin: job.salaryMin,
    salaryMax: job.salaryMax,
    currencyCode: job.currencyCode || 'VND',
    salaryNegotiable: Boolean(job.salaryNegotiable),
    salaryNote: job.salaryNote ?? undefined,
    description: job.description ?? undefined,
    benefits: job.benefits ?? undefined,
    requirements: (job.requirements ?? [])
      .filter((r) => !isSkillTag(r))
      .map((r) => ({
        requirementType: r.requirementType,
        content: r.content,
        category: r.category ?? undefined,
      })),
    // Skill tags are stored as SHOULD_HAVE requirements of category SKILL (see toInput).
    skills: Array.from(
      new Set([
        ...(job.requirements ?? []).filter(isSkillTag).map((r) => r.content),
        ...(job.skills ?? []).map((s) => s.skillName || s.skillId),
      ])
    ),

    // Step 3 values
    postingPackage: job.postingPackageCode ?? 'STANDARD',
    targetCandidateCount: job.sourcingTarget ?? undefined,
    sourcingPricePerCv: proposed?.pricePerCv ?? undefined,
    feeMultiplier: proposed?.feeMultiplier ?? (job as any).feeMultiplier ?? undefined,
    annualSalaryPercent,
    warrantyDays: proposed?.warrantyDays ?? (job as any).warrantyDays ?? undefined,
    paymentDueDays: proposed?.paymentDueDays ?? (job as any).paymentDueDays ?? undefined,
    termsNote: proposed?.note ?? (job as any).termsNote ?? undefined,
    templateId: job.templateId ?? undefined,
  };
};

/** Form values → POST/PUT /jobs body, using the backend field names (proposedTerms.pricePerCv, sourcingTarget, ...). */
const toInput = (v: JobFormValues, selectedCode?: ServiceTypeCode, postingPackageId?: string | null): JobUpsertInput => {
  let proposedTerms: ProposedTerms | null = null;

  if (selectedCode === 'HEADHUNT_COD') {
    const validMultiplier = v.feeMultiplier != null && Number(v.feeMultiplier) > 0 ? Number(v.feeMultiplier) : null;
    const validWarranty = v.warrantyDays != null && Number(v.warrantyDays) > 0 ? Number(v.warrantyDays) : null;
    const validPaymentDue = v.paymentDueDays != null && Number(v.paymentDueDays) > 0 ? Number(v.paymentDueDays) : null;
    const hasAnyFee =
      validMultiplier != null ||
      validWarranty != null ||
      validPaymentDue != null ||
      Boolean(v.termsNote && v.termsNote.trim());

    if (hasAnyFee) {
      proposedTerms = {
        feeMultiplier: validMultiplier,
        warrantyDays: validWarranty,
        paymentDueDays: validPaymentDue,
        note: trimOrNull(v.termsNote),
      };
    }
  } else if (selectedCode === 'CV_SOURCING') {
    const validPrice = v.sourcingPricePerCv != null && Number(v.sourcingPricePerCv) > 0 ? Number(v.sourcingPricePerCv) : null;
    const hasAnyFee =
      validPrice != null ||
      Boolean(v.termsNote && v.termsNote.trim());

    if (hasAnyFee) {
      proposedTerms = {
        pricePerCv: validPrice,
        note: trimOrNull(v.termsNote),
      };
    }
  } else {
    proposedTerms = null;
  }

  return {
    serviceTypeId: v.serviceTypeId,
    title: v.title ? v.title.trim() : 'Tin tuyển dụng',
    employmentType: v.employmentType ?? null,
    workMode: v.workMode ?? null,
    location: trimOrNull(v.location),
    workingTime: trimOrNull(v.workingTime),
    quantity: v.quantity ?? 1,
    minExperienceYears: v.minExperienceYears ?? null,
    // MF-01 asks for one clear threshold. Keep the legacy API field empty.
    maxExperienceYears: null,
    salaryMin: v.salaryMin ?? null,
    salaryMax: v.salaryMax ?? null,
    currencyCode: v.currencyCode || 'VND',
    salaryNegotiable: Boolean(v.salaryNegotiable),
    salaryNote: trimOrNull(v.salaryNote),
    description: trimOrNull(v.description),
    benefits: trimOrNull(v.benefits),
    requirements: [
      ...(v.requirements ?? [])
        .filter((r) => r && r.content?.trim())
        .sort((a, b) => {
          if (a.requirementType === 'MUST_HAVE' && b.requirementType !== 'MUST_HAVE') return -1;
          if (a.requirementType !== 'MUST_HAVE' && b.requirementType === 'MUST_HAVE') return 1;
          return 0;
        })
        .map((r) => ({
          requirementType: r.requirementType,
          content: r.content.trim(),
          category: trimOrNull(r.category),
        })),
      // The skills catalog (GET /skills) is candidate-only, so a Client cannot send skill ids.
      // Each tag becomes a SKILL requirement: kept with the job and read by AI scoring.
      // If no specific MUST_HAVE requirement is present, skills are treated as MUST_HAVE so backend validation passes.
      ...(() => {
        const hasMustHaveReq = (v.requirements ?? []).some((r) => r && r.requirementType === 'MUST_HAVE' && r.content?.trim());
        const skillType = (!hasMustHaveReq ? 'MUST_HAVE' : 'SHOULD_HAVE') as JobRequirementType;
        return Array.from(new Set((v.skills ?? []).map((name) => name.trim()).filter(Boolean))).map((name) => ({
          requirementType: skillType,
          content: name,
          category: SKILL_CATEGORY,
        }));
      })(),
    ],
    skills: [],
    // End of the chosen local day, sent as UTC: the API stores timestamptz and rejects dates without an offset.
    applicationDeadline: trimOrNull(v.deadline) ? dayjs(v.deadline).endOf('day').toISOString() : null,
    postingPackageId: selectedCode === 'CV_APPLICATION' ? postingPackageId ?? null : null,
    sourcingTarget: selectedCode === 'CV_SOURCING' ? (v.targetCandidateCount ?? null) : null,
    proposedTerms,
    templateId: v.templateId ?? null,
  };
};

/** Fields required before PENDING_REVIEW can be approved/submitted. */
const submitBlockers = (
  v: JobFormValues,
  serviceCode?: ServiceTypeCode,
  hasServiceSelected?: boolean
): { field: (string | number)[]; message: string; step: number }[] => {
  const missing: { field: (string | number)[]; message: string; step: number }[] = [];

  // Step 1
  if (!v.serviceTypeId && !hasServiceSelected) {
    missing.push({ field: ['serviceTypeId'], message: 'Chọn loại dịch vụ.', step: 0 });
  }

  // Step 2
  if (!trimOrNull(v.title)) {
    missing.push({ field: ['title'], message: 'Nhập tên vị trí tuyển dụng.', step: 1 });
  }
  if (!v.employmentType) {
    missing.push({ field: ['employmentType'], message: 'Chọn loại hình làm việc.', step: 1 });
  }
  if (!v.workMode) {
    missing.push({ field: ['workMode'], message: 'Chọn hình thức làm việc.', step: 1 });
  }
  if (!v.quantity || v.quantity < 1) {
    missing.push({ field: ['quantity'], message: 'Nhập số lượng cần tuyển (tối thiểu 1).', step: 1 });
  }
  if (!trimOrNull(v.location)) {
    missing.push({ field: ['location'], message: 'Nhập địa điểm làm việc.', step: 1 });
  }
  if (!trimOrNull(v.description)) {
    missing.push({ field: ['description'], message: 'Nhập mô tả công việc.', step: 1 });
  }
  if (!trimOrNull(v.benefits)) {
    missing.push({ field: ['benefits'], message: 'Nhập quyền lợi cho ứng viên.', step: 1 });
  }
  const hasMustHaveReq = (v.requirements ?? []).some((r) => r?.requirementType === 'MUST_HAVE' && r.content?.trim());
  const hasSkills = (v.skills ?? []).some((s) => Boolean(s?.trim()));
  if (!hasMustHaveReq && !hasSkills) {
    missing.push({ field: ['requirements'], message: 'Thêm ít nhất một yêu cầu bắt buộc hoặc nhập kỹ năng.', step: 1 });
  }
  if (!trimOrNull(v.deadline)) {
    missing.push({ field: ['deadline'], message: 'Chọn hạn nhận hồ sơ.', step: 1 });
  }

  // Step 3
  if (serviceCode === 'CV_SOURCING') {
    if (!v.targetCandidateCount || v.targetCandidateCount < 1) {
      missing.push({ field: ['targetCandidateCount'], message: 'Nhập số lượng hồ sơ muốn nhận (bắt buộc).', step: 2 });
    }
  }

  return missing;
};

const applyServerFieldErrors = (form: FormInstance<JobFormValues>, error: unknown): boolean => {
  if (!axios.isAxiosError(error)) return false;
  const errors = (error.response?.data as { errors?: Record<string, string[]> } | undefined)?.errors;
  if (!errors) return false;
  const fields = Object.entries(errors).map(([key, messages]) => {
    const path = key
      .split('.')
      .flatMap((part) => {
        const m = part.match(/^(\w+)\[(\d+)\]$/);
        const camel = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
        return m ? [camel(m[1]), Number(m[2])] : [camel(part)];
      });
    return { name: path as (string | number)[], errors: messages };
  });
  form.setFields(fields as Parameters<typeof form.setFields>[0]);
  return fields.length > 0;
};

export const hasStep2Content = (values: Partial<JobFormValues>): boolean => {
  if (values.title && values.title.trim().length > 0) return true;
  if (values.description && values.description.trim().length > 0) return true;
  if (values.benefits && values.benefits.trim().length > 0) return true;
  if (values.skills && values.skills.length > 0) return true;
  if (
    values.requirements &&
    values.requirements.some((r) => r && r.content && r.content.trim().length > 0)
  ) {
    return true;
  }
  return false;
};

// ─── Component ───────────────────────────────────────────────────────────────

export const JobFormPage: React.FC = () => {
  const { id: jobId } = useParams<{ id: string }>();
  const isEdit = Boolean(jobId);
  const navigate = useNavigate();
  const { message, modal } = AntApp.useApp();
  const [form] = Form.useForm<JobFormValues>();

  const [currentStep, setCurrentStep] = useState<number>(0);
  // Salary range picked in the select; undefined means "derive it from the saved values".
  const [salaryRangePick, setSalaryRangePick] = useState<string | undefined>();
  const [errorSummary, setErrorSummary] = useState<string[]>([]);
  const [stepErrors, setStepErrors] = useState<Record<number, boolean>>({});
  const [requirementsError, setRequirementsError] = useState<string | null>(null);
  const [saving, setSaving] = useState<'draft' | 'submit' | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const handleApplyTemplate = (template: JobTemplate, mergedSkills: string[], sourceJob?: Partial<Job>) => {
    const nonSkillRequirements = (template.requirements ?? [])
      .filter((r) => (r.category || '').toUpperCase() !== 'SKILL')
      .map((r) => ({
        requirementType: r.requirementType,
        content: r.content,
        category: r.category ?? undefined,
      }));

    form.setFieldsValue({
      title: template.title || '',
      employmentType: template.employmentType ?? undefined,
      minExperienceYears: template.minExperienceYears,
      maxExperienceYears: template.maxExperienceYears,
      description: template.description || '',
      benefits: template.benefits || '',
      requirements:
        nonSkillRequirements.length > 0
          ? nonSkillRequirements
          : [{ requirementType: 'MUST_HAVE', content: '' }],
      skills: mergedSkills,
      // An Excel JD has no template id; never send an empty one to the API.
      templateId: template.templateId || undefined,
    });
    // Reusing the Client's own job also copies the job-specific terms that system templates never carry.
    if (sourceJob) {
      form.setFieldsValue({
        salaryMin: sourceJob.salaryMin ?? undefined,
        salaryMax: sourceJob.salaryMax ?? undefined,
        salaryNegotiable: sourceJob.salaryNegotiable ?? false,
        salaryNote: sourceJob.salaryNote ?? undefined,
        currencyCode: sourceJob.currencyCode || undefined,
        location: sourceJob.location ?? undefined,
        workingTime: sourceJob.workingTime ?? undefined,
        quantity: sourceJob.quantity,
      });
      if (sourceJob.location && (sourceJob.location.includes(';') || sourceJob.location.includes('\n'))) {
        setHasMultipleLocations(true);
      }
    }
  };

  // Dedicated Component State for selected service to ensure robustness across steps
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [selectedServiceCode, setSelectedServiceCode] = useState<ServiceTypeCode | undefined>();
  const [hasMultipleLocations, setHasMultipleLocations] = useState<boolean>(false);

  const serviceTypes = useServiceTypes();
  const existing = useJobDetail(jobId);
  const { create, update, submit } = useJobMutations();
  // Packages, prices and limits come from the backend (admin-configurable), never from the FE.
  const postingPackages = usePostingPackages();
  // FREE is limited per company (active jobs / cooldown); the backend decides who may use it.
  const eligibility = usePostingEligibility();
  const freeBlocked = eligibility.data ? !eligibility.data.canUseFreePackage : false;
  const freeBlockedReason = (() => {
    const e = eligibility.data;
    if (!e || e.canUseFreePackage) return null;
    if (e.reason) return e.reason;
    if (e.nextFreeAvailableDate) return `Dùng lại được từ ${dayjs(e.nextFreeAvailableDate).format('DD/MM/YYYY')}`;
    return `Đã dùng ${e.activeJobsCount}/${e.freeActiveLimit} tin miễn phí đang hoạt động`;
  })();
  const packageCards: PostingPackageInfo[] = useMemo(
    () =>
      (postingPackages.data ?? [])
        .filter((p) => p.isActive)
        .map((p) => ({
          key: p.code,
          name:
            p.code === 'FREE'
              ? 'Gói dùng thử'
              : p.code === 'STANDARD'
                ? 'Gói tiêu chuẩn'
                : p.code === 'PREMIUM'
                  ? 'Gói nổi bật'
                  : p.name,
          price: p.price,
          priceText: p.price > 0 ? `${p.price.toLocaleString('vi-VN')}đ` : 'Miễn phí',
          days: p.durationDays,
          maxCandidates: p.maxApplications ?? 0,
          features: p.description ? [p.description] : [],
        })),
    [postingPackages.data]
  );

  // Only real service types from the API: their ids are what POST /jobs needs.
  // Keep deterministic display order: CV App -> CV Sourcing -> Headhunt.
  const availableServiceTypes = useMemo(() => {
    const order: Record<string, number> = { CV_APPLICATION: 0, CV_SOURCING: 1, HEADHUNT_COD: 2 };
    return [...(serviceTypes.data ?? [])].sort((a, b) => (order[a.code] ?? 99) - (order[b.code] ?? 99));
  }, [serviceTypes.data]);

  // Watch entire form for live readiness and preview
  const watchedValues = Form.useWatch((v) => v, form) as Partial<JobFormValues> | undefined;
  const watched = useMemo(() => watchedValues ?? {}, [watchedValues]);

  // Effective Service ID and Code (from React State or form watch)
  const effectiveServiceId = selectedServiceId || watched.serviceTypeId || '';
  const effectiveCode: ServiceTypeCode | undefined = useMemo(() => {
    if (selectedServiceCode) return selectedServiceCode;
    if (effectiveServiceId) {
      const match = availableServiceTypes.find((s) => s.id === effectiveServiceId || s.code === (effectiveServiceId as any));
      return match?.code;
    }
    return undefined;
  }, [selectedServiceCode, effectiveServiceId, availableServiceTypes]);

  const hasSkills = (watched.skills ?? []).some((s) => Boolean(s?.trim()));
  const hasMustHaveReq = (watched.requirements ?? []).some((r) => r?.requirementType === 'MUST_HAVE' && r.content?.trim());
  const hasMustHave = hasMustHaveReq || hasSkills;

  useEffect(() => {
    if (hasMustHave && requirementsError) {
      setRequirementsError(null);
    }
  }, [hasMustHave, requirementsError]);

  // Load existing job details
  useEffect(() => {
    if (existing.data) {
      const job = existing.data;
      form.setFieldsValue(toFormValues(job));
      if (job.location && (job.location.includes(';') || job.location.includes('\n'))) {
        setHasMultipleLocations(true);
      }

      if (job.serviceTypeId) {
        setSelectedServiceId(job.serviceTypeId);
      }
      if (job.serviceTypeCode) {
        setSelectedServiceCode(job.serviceTypeCode);
      } else if (job.serviceTypeId) {
        const found = availableServiceTypes.find((s) => s.id === job.serviceTypeId || s.code === (job.serviceTypeId as any));
        if (found) setSelectedServiceCode(found.code);
      }
    }
  }, [existing.data, form, availableServiceTypes]);

  const editable = !isEdit || (existing.data ? clientActions(existing.data.status).canEdit : false);
  const serviceTypeLocked = isEdit && existing.data?.status !== 'DRAFT';

  // Checklist items mapping to steps and fields
  const checklist = useMemo(() => {
    const hasService = Boolean(selectedServiceId || watched.serviceTypeId || selectedServiceCode);
    const base = [
      { label: 'Chọn loại dịch vụ', done: hasService, step: 0, field: 'form-service-section' },
      { label: 'Tên vị trí', done: Boolean(watched.title?.trim()), step: 1, field: 'form-title-item' },
      { label: 'Loại hình làm việc', done: Boolean(watched.employmentType), step: 1, field: 'form-employment-item' },
      { label: 'Hình thức làm việc', done: Boolean(watched.workMode), step: 1, field: 'form-work-mode-item' },
      { label: 'Địa điểm', done: Boolean(watched.location?.trim()), step: 1, field: 'form-location-item' },
      { label: 'Mô tả công việc', done: Boolean(watched.description?.trim()), step: 1, field: 'form-desc-item' },
      { label: 'Quyền lợi', done: Boolean(watched.benefits?.trim()), step: 1, field: 'form-benefits-item' },
      { label: 'Ít nhất 1 yêu cầu bắt buộc / kỹ năng', done: hasMustHave, step: 1, field: 'form-requirements-item' },
      { label: 'Hạn nhận hồ sơ', done: Boolean(watched.deadline), step: 1, field: 'form-deadline-item' },
    ];
    if (effectiveCode === 'CV_SOURCING') {
      base.push({
        label: 'Số lượng hồ sơ muốn nhận',
        done: Boolean(watched.targetCandidateCount && watched.targetCandidateCount > 0),
        step: 2,
        field: 'form-cv-count-item',
      });
    }
    return base;
  }, [watched, selectedServiceId, selectedServiceCode, effectiveCode, hasMustHave]);

  const doneCount = checklist.filter((c) => c.done).length;
  const percent = Math.round((doneCount / checklist.length) * 100);
  const ready = doneCount === checklist.length;

  // Jump from checklist or review to specific step & field
  const goToStep = (stepIdx: number, fieldId?: string) => {
    setCurrentStep(stepIdx);
    if (fieldId) {
      setTimeout(() => {
        document.getElementById(fieldId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
    }
  };

  // ─── Step 1 Service Selection with Change Confirmation ───────────────────────

  const handleSelectService = (st: ServiceType) => {
    if (serviceTypeLocked || !editable) return;
    const currentId = selectedServiceId || form.getFieldValue('serviceTypeId');
    if (currentId === st.id) return;

    const currentValues = form.getFieldsValue();
    const currentCode = effectiveCode;
    const hasOldStep3 = hasStep3Data(currentValues, currentCode);

    const applyChange = () => {
      setSelectedServiceId(st.id);
      setSelectedServiceCode(st.code);

      form.setFieldsValue({
        serviceTypeId: st.id,
        postingPackage: 'STANDARD',
        targetCandidateCount: undefined,
        sourcingPricePerCv: undefined,
        feeMultiplier: undefined,
        annualSalaryPercent: undefined,
        warrantyDays: undefined,
        paymentDueDays: undefined,
        termsNote: undefined,
      });

    };

    if (hasOldStep3) {
      modal.confirm({
        title: 'Xác nhận thay đổi loại dịch vụ?',
        icon: <ExclamationCircleOutlined className="text-amber-500" />,
        content:
          'Bạn đã nhập thông tin nhu cầu & chi phí ở Bước 3. Nếu chuyển đổi sang dịch vụ khác, các thông tin chi phí của dịch vụ cũ sẽ bị xóa.',
        okText: 'Đổi dịch vụ & xóa dữ liệu cũ',
        cancelText: 'Giữ nguyên',
        onOk: applyChange,
      });
    } else {
      applyChange();
    }
  };

  // ─── Step Navigation ────────────────────────────────────────────────────────

  const STEP1_FIELD_ANCHORS: Record<string, string> = {
    title: 'form-title-item',
    employmentType: 'form-employment-item',
    workMode: 'form-work-mode-item',
    quantity: 'form-quantity-item',
    location: 'form-location-item',
    description: 'form-desc-item',
    benefits: 'form-benefits-item',
    requirements: 'form-requirements-item',
    deadline: 'form-deadline-item',
  };

  const STEP1_FORM_FIELDS = [
    'title',
    'employmentType',
    'workMode',
    'quantity',
    'location',
    'description',
    'benefits',
    'deadline',
  ] as const;

  const validateStep = (step: number): boolean => {
    const values = form.getFieldsValue();
    if (step === 0) {
      if (!selectedServiceId && !values.serviceTypeId) {
        message.warning('Vui lòng chọn loại dịch vụ trước khi tiếp tục.');
        return false;
      }
      return true;
    }
    if (step === 1) {
      const step1Blockers = submitBlockers(values, effectiveCode, true).filter((b) => b.step === 1);
      const blockerByField = new Map<string, string>();
      step1Blockers.forEach((b) => {
        blockerByField.set(String(b.field[0]), b.message);
      });

      form.setFields(
        STEP1_FORM_FIELDS.map((fieldName) => ({
          name: [fieldName],
          errors: blockerByField.has(fieldName) ? [blockerByField.get(fieldName)!] : [],
        })) as Parameters<typeof form.setFields>[0]
      );

      setRequirementsError(blockerByField.get('requirements') ?? null);

      if (step1Blockers.length > 0) {
        setStepErrors((prev) => ({ ...prev, 1: true }));
        const firstBlocker = step1Blockers[0];
        const firstFieldKey = String(firstBlocker.field[0]);
        message.warning(firstBlocker.message);
        const anchorId = STEP1_FIELD_ANCHORS[firstFieldKey];
        if (firstFieldKey !== 'requirements') {
          form.scrollToField?.(firstBlocker.field, { behavior: 'smooth', block: 'center' });
        }
        if (anchorId) {
          document.getElementById(anchorId)?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        }
        return false;
      }

      setStepErrors((prev) => (prev[1] ? { ...prev, 1: false } : prev));
      return true;
    }
    if (step === 2) {
      if (effectiveCode === 'CV_SOURCING') {
        if (!values.targetCandidateCount || values.targetCandidateCount < 1) {
          message.warning('Vui lòng nhập số lượng hồ sơ muốn nhận.');
          return false;
        }
      }
      return true;
    }
    return true;
  };

  const handleNext = () => {
    if (validateStep(currentStep)) {
      setCurrentStep((s) => Math.min(s + 1, 3));
    }
  };

  const handleStepClick = (target: number) => {
    if (target === currentStep) return;
    if (target > currentStep) {
      if (!validateStep(currentStep)) return;
    }
    setCurrentStep(target);
  };

  // ─── Save & Submit ──────────────────────────────────────────────────────────

  const save = async (andSubmit: boolean) => {
    setErrorSummary([]);
    const formValues = form.getFieldsValue();
    const newStepErrors: Record<number, boolean> = {};

    // Ensure serviceTypeId is synced from React state if needed
    if (!formValues.serviceTypeId && effectiveServiceId) {
      formValues.serviceTypeId = effectiveServiceId;
      form.setFieldValue('serviceTypeId', effectiveServiceId);
    }

    if (andSubmit) {
      const blockers = submitBlockers(formValues, effectiveCode, Boolean(effectiveServiceId));
      if (blockers.length > 0) {
        blockers.forEach((b) => {
          newStepErrors[b.step] = true;
        });
        setStepErrors(newStepErrors);

        form.setFields(
          blockers
            .filter((b) => b.field[0] !== 'requirements')
            .map((b) => ({ name: b.field, errors: [b.message] })) as Parameters<typeof form.setFields>[0]
        );
        setRequirementsError(blockers.find((b) => b.field[0] === 'requirements')?.message ?? null);

        setErrorSummary([
          'Chưa đủ thông tin bắt buộc để gửi duyệt (bạn vẫn có thể chọn "Lưu nháp"):',
          ...blockers.map((b) => b.message),
        ]);

        const firstErrorStep = blockers[0]?.step;
        if (firstErrorStep !== undefined && firstErrorStep !== currentStep) {
          setCurrentStep(firstErrorStep);
        }

        requestAnimationFrame(() => summaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        return;
      }
    }

    setSaving(andSubmit ? 'submit' : 'draft');
    try {
      const packageCode = formValues.postingPackage || 'STANDARD';
      const packageId = postingPackages.data?.find((p) => p.code === packageCode)?.packageId ?? null;
      const input = toInput(formValues, effectiveCode, packageId);
      let savedId: string;

      if (isEdit && existing.data) {
        const res = await update.mutateAsync({
          jobId: existing.data.jobId,
          input,
          token: existing.data.concurrencyToken,
        });
        savedId = res.data.jobId;
      } else {
        const res = await create.mutateAsync(input);
        savedId = res.data.jobId;
      }

      if (andSubmit) {
        const fresh = await jobsApi.getById(savedId);
        const res = await submit.mutateAsync({ jobId: savedId, token: fresh.concurrencyToken });
        message.success(res.message || 'Đã gửi duyệt tin tuyển dụng thành công.');
      } else {
        message.success('Đã lưu bản nháp tin tuyển dụng.');
      }
      navigate('/client/jobs');
    } catch (err) {
      const mapped = applyServerFieldErrors(form, err);
      const text = getApiErrorMessage(err);
      setErrorSummary([mapped ? 'Một số thông tin chưa hợp lệ, xem chi tiết ở từng ô bên dưới.' : text]);
      requestAnimationFrame(() => summaryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    } finally {
      setSaving(null);
    }
  };

  // ─── Render States ──────────────────────────────────────────────────────────

  useEffect(() => {
    if (freeBlocked && watched.postingPackage === 'FREE') form.setFieldValue('postingPackage', 'STANDARD');
  }, [freeBlocked, watched.postingPackage, form]);

  if (isEdit && existing.isLoading) {
    return <Skeleton active paragraph={{ rows: 14 }} />;
  }
  if (isEdit && existing.isError) {
    return (
      <Alert
        type="error"
        showIcon
        message="Không tải được tin tuyển dụng"
        description={getApiErrorMessage(existing.error)}
      />
    );
  }

  const selectedPkg = packageCards.find((p) => p.key === (watched.postingPackage || 'STANDARD')) ?? packageCards[0];

  // "Gửi duyệt" only appears on the last step, after the service, details and needs/fees steps are done.
  const REVIEW_STEP = 3;
  const submitButton = (block?: boolean) => currentStep < REVIEW_STEP ? null : (
    <Button
      type="primary"
      size="large"
      block={block}
      className="!bg-blue-600 hover:!bg-blue-700 !text-white !rounded-lg !border-0 font-medium shadow-sm transition-all active:scale-[0.98]"
      onClick={() => save(true)}
      loading={saving === 'submit'}
      disabled={saving === 'draft'}
    >
      Gửi duyệt
    </Button>
  );

  const draftButton = (block?: boolean) => (
    <Button
      size="large"
      block={block}
      onClick={() => save(false)}
      loading={saving === 'draft'}
      disabled={saving === 'submit'}
    >
      Lưu nháp
    </Button>
  );

  // ─── Step Items ─────────────────────────────────────────────────────────────

  const stepsConfig = [
    {
      title: 'Chọn dịch vụ',
      description: effectiveCode ? SERVICE_META[effectiveCode]?.tag : '1 trong 3 dịch vụ',
      status: stepErrors[0] ? ('error' as const) : undefined,
    },
    {
      title: 'Mô tả công việc',
      description: 'Thông tin vị trí',
      status: stepErrors[1] ? ('error' as const) : undefined,
    },
    {
      title: 'Nhu cầu & chi phí',
      description: effectiveCode === 'CV_APPLICATION' ? 'Chọn gói đăng tin' : 'Nhu cầu và đề xuất',
      status: stepErrors[2] ? ('error' as const) : undefined,
    },
    {
      title: 'Xem lại & gửi duyệt',
      description: 'Kiểm tra thông tin',
      status: stepErrors[3] ? ('error' as const) : undefined,
    },
  ];

  return (
    <div className={`pb-24 lg:pb-0 ${FONT} animate-[admin-page-in_220ms_cubic-bezier(0.2,0.8,0.2,1)_both]`}>
      {/* Back button */}
      <Button
        type="link"
        icon={<ArrowLeftOutlined />}
        className="!mb-2 !px-0 text-slate-600 hover:text-slate-900"
        onClick={() => navigate('/client/jobs')}
      >
        Tin tuyển dụng của tôi
      </Button>

      {/* Header */}
      <PageHero
        eyebrow="Tuyển dụng"
        title={isEdit ? 'Sửa tin tuyển dụng' : 'Đăng tin tuyển dụng mới'}
        tip
        description="Tạo tin theo 4 bước. Bạn lưu nháp được bất cứ lúc nào và gửi HR Connect duyệt khi đã đủ thông tin."
      />

      {/* 4-Step Navigation Bar */}
      <div className="mb-6 rounded-2xl border border-solid border-slate-200 bg-white p-4 shadow-sm">
        <Steps
          current={currentStep}
          onChange={handleStepClick}
          items={stepsConfig}
          className="job-form-steps"
        />
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* ── Main Form Column ────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-5">
          {!editable && existing.data && (
            <Alert
              type="info"
              showIcon
              message={`Tin đang ở trạng thái "${JOB_STATUS[existing.data.status]?.label ?? existing.data.status}" nên không sửa được nội dung`}
              description={LOCKED_JOB_NEXT_STEP[existing.data.status] ?? 'Chỉ sửa được tin ở trạng thái Bản nháp hoặc Bị từ chối.'}
            />
          )}
          {existing.data?.status === 'REJECTED' && existing.data.statusReason && (
            <Alert
              type="warning"
              showIcon
              message="HR Connect đã từ chối tin này"
              description={existing.data.statusReason}
            />
          )}

          {errorSummary.length > 0 && (
            <div ref={summaryRef} tabIndex={-1} role="alert" className="outline-none">
              <Alert
                type="error"
                showIcon
                message="Chưa lưu được tin tuyển dụng"
                description={
                  <ul className="m-0 pl-4 space-y-1">
                    {errorSummary.map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                }
              />
            </div>
          )}

          <Form<JobFormValues>
            form={form}
            layout="vertical"
            preserve={true}
            requiredMark={(label, info) =>
              info.required ? (
                <span>
                  {label} <span className="text-red-500 font-bold ml-0.5">*</span>
                </span>
              ) : (
                label
              )
            }
            initialValues={EMPTY_VALUES}
            disabled={!editable || saving !== null}
            validateTrigger="onBlur"
            className="space-y-5"
          >
            {/* Hidden field to keep serviceTypeId registered in Form */}
            <Form.Item name="serviceTypeId" hidden noStyle>
              <Input type="hidden" />
            </Form.Item>
            {/* Registered so getFieldsValue() keeps it: the backend counts template usage from it. */}
            <Form.Item name="templateId" hidden noStyle>
              <Input type="hidden" />
            </Form.Item>

            {/* ═════════════════════════════════════════════════════════════════
                BƯỚC 1: CHỌN DỊCH VỤ
                ═════════════════════════════════════════════════════════════════ */}
            <div className={currentStep === 0 ? 'space-y-5' : 'hidden'}>
              <section id="form-service-section" className="admin-surface p-5 sm:p-7 space-y-6">
                <header>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                      1
                    </span>
                    <h2 id="service-picker-heading" className="m-0 text-[18px] font-semibold text-slate-900">
                      Chọn loại dịch vụ tuyển dụng <span className="text-red-500 font-bold ml-1">*</span>
                    </h2>
                  </div>
                  <p className="m-0 text-[13.5px] text-slate-600">
                    So sánh 3 mô hình theo người sàng lọc hồ sơ và cách tính phí, rồi chọn mô hình phù hợp với vị trí cần tuyển.
                  </p>
                </header>

                <div>
                  {serviceTypes.isLoading ? (
                    <div className="grid gap-4 md:grid-cols-3">
                      <Skeleton.Button active block style={{ height: 180 }} />
                      <Skeleton.Button active block style={{ height: 180 }} />
                      <Skeleton.Button active block style={{ height: 180 }} />
                    </div>
                  ) : serviceTypes.isError || availableServiceTypes.length === 0 ? (
                    <Alert
                      type={serviceTypes.isError ? 'error' : 'warning'}
                      showIcon
                      message={serviceTypes.isError ? 'Không tải được loại dịch vụ tuyển dụng' : 'Chưa có loại dịch vụ nào đang mở'}
                      description={
                        serviceTypes.isError
                          ? getApiErrorMessage(serviceTypes.error)
                          : 'Vui lòng liên hệ HR Connect để được hỗ trợ.'
                      }
                      action={
                        <Button size="small" onClick={() => serviceTypes.refetch()} loading={serviceTypes.isFetching}>
                          Thử lại
                        </Button>
                      }
                    />
                  ) : (
                    <div role="radiogroup" aria-labelledby="service-picker-heading" className="grid gap-4 lg:grid-cols-3">
                      {availableServiceTypes.map((st: ServiceType) => {
                        const meta: ServiceMeta = SERVICE_META[st.code] ?? {
                          code: st.code,
                          tag: 'Dịch vụ',
                          color: 'blue',
                          icon: <ProfileOutlined />,
                          defaultTitle: st.name,
                          defaultSummary: st.description ?? '',
                          bestFor: '',
                          includes: [],
                          screenedBy: '',
                          payTitle: 'Theo chính sách dịch vụ',
                          payDetail: 'Áp dụng theo chính sách dịch vụ của HR Connect.',
                        };
                        const isSelected =
                          selectedServiceId === st.id ||
                          selectedServiceCode === st.code ||
                          watched.serviceTypeId === st.id;
                        const disabled = serviceTypeLocked || !editable;

                        return (
                          <div
                            key={st.id}
                            role="radio"
                            aria-checked={isSelected}
                            aria-disabled={disabled || undefined}
                            tabIndex={0}
                            onClick={() => handleSelectService(st)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleSelectService(st);
                              }
                            }}
                            className={`group relative flex flex-col rounded-2xl border border-solid bg-white text-left transition-[border-color,box-shadow] duration-200 outline-none focus-visible:ring-4 focus-visible:ring-blue-200 ${isSelected
                                ? 'border-blue-600 shadow-[0_0_0_1px_theme(colors.blue.600),0_12px_32px_-16px_rgba(37,99,235,0.45)]'
                                : 'border-slate-200 shadow-sm hover:border-slate-300 hover:shadow-md'
                              } ${disabled ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'}`}
                          >
                            <div className="flex flex-1 flex-col p-5">
                              <div className="flex items-start justify-between gap-3">
                                <div
                                  aria-hidden
                                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-solid text-[22px] transition-colors ${isSelected ? 'border-blue-200 text-blue-600' : 'border-slate-200 text-slate-600 group-hover:text-slate-800'
                                    }`}
                                >
                                  {meta.icon}
                                </div>
                                {isSelected ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2.5 py-1 text-[12px] font-semibold text-white">
                                    <CheckOutlined aria-hidden className="text-[11px]" />
                                    Đã chọn
                                  </span>
                                ) : (
                                  <span
                                    aria-hidden
                                    className="mt-1 h-5 w-5 rounded-full border-2 border-solid border-slate-300 bg-white transition-colors group-hover:border-slate-400"
                                  />
                                )}
                              </div>

                              <div className="mt-4 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                                {meta.tag}
                              </div>
                              <h3 className="m-0 mt-1 text-[18px] font-bold leading-snug text-slate-900">
                                {/* FE wording first: the API name of HEADHUNT_COD is "Headhunt COD", which the UI no longer shows. */}
                                {meta.defaultTitle || st.name}
                              </h3>
                              <p className="m-0 mt-2 text-[13.5px] leading-relaxed text-slate-600">{meta.defaultSummary}</p>

                              {meta.bestFor && (
                                <p className="m-0 mt-3 text-[13px] leading-relaxed text-slate-700">
                                  <span className="font-semibold text-slate-900">Phù hợp khi: </span>
                                  {meta.bestFor}
                                </p>
                              )}

                              {meta.includes.length > 0 && (
                                <ul className="m-0 mt-4 list-none space-y-2 border-0 border-t border-solid border-slate-100 p-0 pt-4">
                                  {meta.includes.map((item) => (
                                    <li key={item} className="flex items-start gap-2 text-[13px] leading-snug text-slate-700">
                                      <CheckOutlined aria-hidden className="mt-[3px] shrink-0 text-[12px] text-emerald-600" />
                                      <span>{item}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>

                            <div
                              className={`rounded-b-2xl border-0 border-t border-solid px-5 py-4 transition-colors ${isSelected ? 'border-blue-100 bg-blue-50/60' : 'border-slate-100 bg-slate-50/80'
                                }`}
                            >
                              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                                <WalletOutlined aria-hidden />
                                Chi phí
                              </div>
                              <div className="mt-1 text-[14.5px] font-bold text-slate-900">{meta.payTitle}</div>
                              <p className="m-0 mt-1 text-[12.5px] leading-relaxed text-slate-600">{meta.payDetail}</p>
                              {meta.screenedBy && (
                                <div className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-1 text-[12px] font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
                                  <TeamOutlined aria-hidden className="text-slate-500" />
                                  {meta.screenedBy}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {serviceTypeLocked && (
                    <div className="mt-2 text-xs text-slate-500">Chỉ đổi được loại dịch vụ khi tin còn là bản nháp.</div>
                  )}
                </div>

                <div className="flex justify-end pt-4 border-0 border-t border-solid border-slate-100">
                  <Button
                    type="primary"
                    size="large"
                    className="!bg-blue-600 hover:!bg-blue-700 !text-white !rounded-lg !border-0 font-medium shadow-sm transition-all active:scale-[0.98] px-8"
                    onClick={handleNext}
                    disabled={!effectiveServiceId}
                  >
                    Tiếp tục
                  </Button>
                </div>
              </section>
            </div>

            {/* ═════════════════════════════════════════════════════════════════
                BƯỚC 2: THÔNG TIN CÔNG VIỆC
                ═════════════════════════════════════════════════════════════════ */}
            <div className={currentStep === 1 ? 'space-y-5' : 'hidden'}>
              {/* F1 & F2: Bắt đầu nhanh từ mẫu tuyển dụng */}
              <JobTemplatePicker
                editable={editable}
                hasStep2Content={() => hasStep2Content(form.getFieldsValue())}
                currentSkills={watched.skills ?? []}
                currentTemplateId={watched.templateId}
                currentJobId={jobId}
                onApplyTemplate={handleApplyTemplate}
                defaultOpen={!isEdit && !hasStep2Content(existing.data ? toFormValues(existing.data) : {})}
              />

              {/* 1. Basic Info */}
              <section className="admin-surface p-5 sm:p-7 space-y-5">
                <header className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                    2.1
                  </span>
                  <h2 className="m-0 text-[17px] font-semibold text-slate-900">Thông tin vị trí</h2>
                </header>

                <div id="form-title-item">
                  <Form.Item
                    name="title"
                    label="Vị trí"
                    rules={[
                      { required: true, whitespace: true, message: 'Vui lòng nhập tên vị trí.' },
                      { max: 255, message: 'Tối đa 255 ký tự.' },
                    ]}
                  >
                    <Input size="large" placeholder="Ví dụ: Kỹ sư Backend .NET hoặc Chuyên viên Marketing" />
                  </Form.Item>
                </div>

                <div className="grid gap-x-4 md:grid-cols-2">
                  <div id="form-employment-item">
                    <Form.Item
                      name="employmentType"
                      label="Loại hình làm việc"
                      rules={[{ required: true, message: 'Chọn loại hình làm việc.' }]}
                    >
                      <Select
                        size="large"
                        allowClear
                        placeholder="Chọn loại hình làm việc"
                        options={(Object.keys(EMPLOYMENT_TYPE_LABEL) as EmploymentType[]).map((k) => ({
                          value: k,
                          label: EMPLOYMENT_TYPE_LABEL[k],
                        }))}
                      />
                    </Form.Item>
                  </div>

                  <div id="form-work-mode-item">
                    <Form.Item
                      name="workMode"
                      label="Hình thức làm việc"
                      rules={[{ required: true, message: 'Chọn hình thức làm việc.' }]}
                    >
                      <Select
                        size="large"
                        allowClear
                        placeholder="Chọn hình thức làm việc"
                        options={WORK_MODE_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: opt.label,
                        }))}
                      />
                    </Form.Item>
                  </div>

                  <div id="form-quantity-item">
                    <Form.Item
                      name="quantity"
                      label="Số lượng"
                      rules={[{ required: true, type: 'number', min: 1, max: 1000, message: 'Từ 1 đến 1000 người.' }]}
                    >
                      <InputNumber size="large" min={1} max={1000} className="w-full" suffix="người" />
                    </Form.Item>
                  </div>

                  <Form.Item
                    name="minExperienceYears"
                    label="Kinh nghiệm"
                    rules={[{ type: 'number', min: 0, max: 50, message: 'Từ 0 đến 50 năm.' }]}
                    extra={
                      <span className="text-xs text-slate-500">
                        Chọn mốc kinh nghiệm hoặc chọn &quot;Khác&quot; để tự nhập số năm tùy chỉnh.
                      </span>
                    }
                  >
                    <ExperienceSelectInput />
                  </Form.Item>

                  <div id="form-location-item" className="md:col-span-2">
                    <Form.Item
                      name="location"
                      label={
                        <span className="inline-flex items-center gap-1.5">
                          <span>Địa điểm làm việc</span>
                          {hasMultipleLocations && (
                            <Tag color="blue" className="m-0 text-[11px] font-normal">
                              Nhiều địa điểm
                            </Tag>
                          )}
                        </span>
                      }
                      rules={[
                        { required: true, message: 'Vui lòng nhập địa điểm làm việc.' },
                        {
                          validator: (_, value) => {
                            if (!value || !value.trim()) {
                              return Promise.reject(new Error('Vui lòng nhập ít nhất một địa điểm làm việc.'));
                            }
                            if (value.length > 255) {
                              return Promise.reject(
                                new Error(`Tổng độ dài các địa điểm là ${value.length}/255 ký tự (vượt quá 255 ký tự).`)
                              );
                            }
                            return Promise.resolve();
                          },
                        },
                      ]}
                    >
                      <JobLocationsInput
                        disabled={!editable}
                        onMultipleChange={setHasMultipleLocations}
                      />
                    </Form.Item>
                  </div>

                  <div className="md:col-span-2">
                    <Form.Item
                      name="workingTime"
                      label="Thời gian làm việc"
                      rules={[{ max: 255, message: 'Tối đa 255 ký tự.' }]}
                    >
                      <AutoComplete
                        allowClear
                        options={WORKING_TIME_OPTIONS}
                        filterOption={(inputValue, option) =>
                          String(option?.label ?? option?.value ?? '')
                            .toLowerCase()
                            .includes(inputValue.toLowerCase())
                        }
                      >
                        {/* Multi-line so the Client can list days and hours on separate lines (HR feedback 28/10). */}
                        <Input.TextArea
                          autoSize={{ minRows: 2, maxRows: 5 }}
                          placeholder={'Chọn mẫu có sẵn hoặc nhập, mỗi ý một dòng. Ví dụ:\nThứ 2 – Thứ 6: 8:00 – 17:30\nThứ 7: làm sáng (cách tuần)'}
                        />
                      </AutoComplete>
                    </Form.Item>
                  </div>
                </div>
              </section>

              {/* 2. Salary */}
              <section className="admin-surface p-5 sm:p-7 space-y-4">
                <header className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                    2.2
                  </span>
                  <h2 className="m-0 text-[17px] font-semibold text-slate-900">Mức lương và đãi ngộ</h2>
                </header>

                {(() => {
                  const usesNonVndCurrency = (watched.currencyCode ?? 'VND') !== 'VND';
                  const salaryRange = usesNonVndCurrency ? SALARY_RANGE_CUSTOM : salaryRangePick ?? salaryRangeOf(watched);
                  const custom = salaryRange === SALARY_RANGE_CUSTOM;
                  const pickRange = (value: string) => {
                    setSalaryRangePick(value);
                    const preset = SALARY_RANGE_PRESETS.find((p) => p.value === value);
                    if (!preset) return;
                    form.setFieldsValue({
                      salaryMin: preset.min ?? undefined,
                      salaryMax: preset.max ?? undefined,
                      ...(value === 'NEGOTIABLE' ? { salaryNegotiable: true } : {}),
                    });
                  };
                  return (
                    <>
                      <div className="grid gap-x-4 md:grid-cols-[1fr_120px]">
                        <Form.Item label="Mức lương" required={false}>
                          <Select
                            size="large"
                            aria-label="Mức lương"
                            placeholder="Chọn khoảng lương"
                            value={salaryRange}
                            disabled={!editable}
                            onChange={pickRange}
                            options={[
                              ...(usesNonVndCurrency ? [] : SALARY_RANGE_PRESETS.map((p) => ({ value: p.value, label: p.label }))),
                              { value: SALARY_RANGE_CUSTOM, label: 'Tự nhập…' },
                            ]}
                          />
                        </Form.Item>
                        <Form.Item name="currencyCode" label="Tiền tệ" rules={currencyCodeRules}>
                          <CurrencyCodeSelect size="large" disabled={!editable} />
                        </Form.Item>
                      </div>

                      {/* From/To stay mounted so preset values are saved; they are shown only for "Tự nhập". */}
                      <div className={custom ? 'grid gap-x-4 md:grid-cols-2' : 'hidden'}>
                        <Form.Item name="salaryMin" label="Từ" rules={[{ type: 'number', min: 0, message: 'Không âm.' }]}>
                          <InputNumber<number> size="large" {...moneyInputProps} placeholder="15.000.000" />
                        </Form.Item>
                        <Form.Item
                          name="salaryMax"
                          label="Đến"
                          dependencies={['salaryMin']}
                          rules={[
                            { type: 'number', min: 0, message: 'Không âm.' },
                            ({ getFieldValue }) => ({
                              validator: (_, v) => {
                                const min = getFieldValue('salaryMin');
                                return v == null || min == null || v >= min
                                  ? Promise.resolve()
                                  : Promise.reject(new Error('Phải ≥ mức "Từ".'));
                              },
                            }),
                          ]}
                        >
                          <InputNumber<number> size="large" {...moneyInputProps} placeholder="30.000.000" />
                        </Form.Item>
                      </div>
                    </>
                  );
                })()}

                {/* What candidates will read on the job page, updated as the Client types. */}
                <div className="-mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-600">
                  <span>Ứng viên sẽ thấy:</span>
                  <span className="rounded-md bg-[color:var(--console-accent-soft)] px-2 py-0.5 font-semibold tabular-nums text-[color:var(--console-accent-strong)]">
                    {formatSalary({
                      salaryMin: watched.salaryMin ?? null,
                      salaryMax: watched.salaryMax ?? null,
                      salaryNegotiable: Boolean(watched.salaryNegotiable),
                      currencyCode: watched.currencyCode ?? 'VND',
                    })}
                  </span>
                  {watched.salaryNegotiable && (watched.salaryMin != null || watched.salaryMax != null) && (
                    <span className="text-slate-500">· có thể thỏa thuận</span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-4 rounded-xl border border-solid border-slate-100 bg-slate-50 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Có thể thỏa thuận</div>
                    <div className="text-[12.5px] text-slate-600">Bật nếu sẵn sàng trao đổi lại mức lương với ứng viên phù hợp.</div>
                  </div>
                  <Form.Item name="salaryNegotiable" valuePropName="checked" noStyle>
                    <Switch aria-label="Có thể thỏa thuận" />
                  </Form.Item>
                </div>

                <Form.Item
                  name="salaryNote"
                  label="Ghi chú lương và đãi ngộ"
                  className="mb-0"
                  extra={<span className="text-xs text-slate-500">Mỗi ý một dòng; cách xuống dòng được giữ nguyên khi hiển thị cho ứng viên.</span>}
                  rules={[{ max: 1000, message: 'Tối đa 1000 ký tự.' }]}
                >
                  <Input.TextArea
                    autoSize={{ minRows: 3, maxRows: 8 }}
                    showCount
                    maxLength={1000}
                    placeholder={'Ví dụ:\nLương gross, review 2 lần/năm\nThưởng hiệu suất theo quý\nLương tháng 13, bảo hiểm sức khỏe'}
                  />
                </Form.Item>
              </section>

              {/* 3. Description & Benefits */}
              <section className="admin-surface p-5 sm:p-7 space-y-4">
                <header className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                    2.3
                  </span>
                  <h2 className="m-0 text-[17px] font-semibold text-slate-900">Mô tả và quyền lợi</h2>
                </header>

                <div id="form-desc-item">
                  <Form.Item
                    name="description"
                    label="Mô tả công việc"
                    rules={[{ required: true, message: 'Vui lòng nhập mô tả công việc.' }]}
                  >
                    <RichTextEditor
                      showCount
                      placeholder={'• Công việc hàng ngày của vị trí\n• Dự án và đội ngũ làm việc cùng\n• Kết quả mong đợi trong 3 - 6 tháng đầu'}
                    />
                  </Form.Item>
                </div>

                <div id="form-benefits-item">
                  <Form.Item
                    name="benefits"
                    label="Quyền lợi"
                    className="mb-0"
                    rules={[
                      { required: true, message: 'Vui lòng nhập quyền lợi ứng viên.' },
                      { max: 10000, message: 'Tối đa 10000 ký tự.' },
                    ]}
                  >
                    <RichTextEditor
                      showCount
                      maxLength={10000}
                      placeholder={'• Chế độ bảo hiểm sức khỏe cao cấp\n• 15 ngày phép/năm, xét tăng lương định kỳ\n• Môi trường làm việc năng động, lộ trình thăng tiến rõ ràng'}
                    />
                  </Form.Item>
                </div>
              </section>

              {/* 4. Requirements & Skills */}
              <section id="form-requirements-item" className="admin-surface p-5 sm:p-7 space-y-5">
                <header className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                      2.4
                    </span>
                    <h2 className="m-0 text-[17px] font-semibold text-slate-900">Yêu cầu ứng viên</h2>
                  </div>
                  <Tag color={hasMustHave ? 'green' : 'orange'} className="m-0 font-medium">
                    {hasMustHave
                      ? hasMustHaveReq
                        ? 'Đã có yêu cầu bắt buộc'
                        : 'Đã có kỹ năng bắt buộc'
                      : 'Cần ít nhất 1 yêu cầu bắt buộc (hoặc kỹ năng)'}
                  </Tag>
                </header>

                <Form.Item
                  name="skills"
                  label="Kỹ năng"
                >
                  <Select
                    mode="tags"
                    size="large"
                    placeholder="Ví dụ: ReactJS, ASP.NET Core, SQL Server, Docker, Tiếng Anh..."
                    options={[
                      { value: 'ASP.NET Core', label: 'ASP.NET Core' },
                      { value: 'C#', label: 'C#' },
                      { value: 'ReactJS', label: 'ReactJS' },
                      { value: 'TypeScript', label: 'TypeScript' },
                      { value: 'Java', label: 'Java' },
                      { value: 'Python', label: 'Python' },
                      { value: 'SQL / PostgreSQL', label: 'SQL / PostgreSQL' },
                      { value: 'Docker & DevOps', label: 'Docker & DevOps' },
                      { value: 'Tiếng Anh giao tiếp', label: 'Tiếng Anh giao tiếp' },
                      { value: 'Kỹ năng giao tiếp', label: 'Kỹ năng giao tiếp' },
                    ]}
                  />
                </Form.Item>

                <div className="space-y-3">
                  <div className="text-sm font-semibold text-slate-900">
                    Yêu cầu cụ thể {!hasSkills && <span className="text-red-500 font-bold ml-0.5">*</span>}
                    {hasSkills && (
                      <span className="text-xs text-slate-500 font-normal ml-2">
                        (không bắt buộc nếu đã nhập kỹ năng)
                      </span>
                    )}
                  </div>
                  <Form.List name="requirements">
                    {(fields, { add, remove }) => (
                      <div className="space-y-3">
                        {fields.map((field, index) => (
                          <div key={field.key} className="rounded-xl border border-solid border-slate-200 bg-slate-50/70 p-3.5">
                            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 md:grid-cols-[auto_minmax(0,1fr)_185px_auto]">
                              <Form.Item
                                name={[field.name, 'requirementType']}
                                label="Mức độ"
                                className="mb-2 md:mb-0"
                                rules={[{ required: true, message: 'Chọn mức độ.' }]}
                              >
                                <Select
                                  aria-label={`Mức độ yêu cầu ${index + 1}`}
                                  style={{ width: 140 }}
                                  options={[
                                    { value: 'MUST_HAVE', label: 'Bắt buộc' },
                                    { value: 'SHOULD_HAVE', label: 'Ưu tiên' },
                                  ]}
                                />
                              </Form.Item>

                              <div className="order-3 col-span-2 md:order-none md:col-span-1">
                                <Form.Item
                                  name={[field.name, 'content']}
                                  label={`Yêu cầu ${index + 1}`}
                                  className="mb-2 md:mb-0"
                                  rules={
                                    hasSkills
                                      ? []
                                      : [
                                        {
                                          required: true,
                                          whitespace: true,
                                          message: 'Nhập nội dung yêu cầu hoặc xóa dòng này.',
                                        },
                                      ]
                                  }
                                >
                                  <Input placeholder="Ví dụ: Tối thiểu 3 năm kinh nghiệm xây dựng RESTful API" />
                                </Form.Item>
                              </div>

                              <div className="order-4 col-span-2 md:order-none md:col-span-1">
                                <Form.Item name={[field.name, 'category']} label="Nhóm" className="mb-0">
                                  <Select
                                    placeholder="Chọn nhóm"
                                    allowClear
                                    showSearch
                                    options={REQUIREMENT_CATEGORY_OPTIONS}
                                    filterOption={(input, option) =>
                                      (option?.label ?? '').toLowerCase().includes(input.toLowerCase()) ||
                                      (option?.value ?? '').toLowerCase().includes(input.toLowerCase())
                                    }
                                  />
                                </Form.Item>
                              </div>

                              <Button
                                type="text"
                                danger
                                icon={<DeleteOutlined />}
                                aria-label={`Xóa yêu cầu ${index + 1}`}
                                onClick={() => remove(field.name)}
                                className="order-2 mt-7 md:order-none"
                              />
                            </div>
                          </div>
                        ))}

                        <Button
                          icon={<PlusOutlined />}
                          onClick={() => add({ requirementType: 'SHOULD_HAVE', content: '' })}
                          block
                          type="dashed"
                          size="large"
                          className="text-slate-700"
                        >
                          Thêm yêu cầu
                        </Button>
                      </div>
                    )}
                  </Form.List>
                  {requirementsError && (
                    <div role="alert" className="text-sm text-[#ff4d4f]">
                      {requirementsError}
                    </div>
                  )}
                </div>
              </section>

              {/* 5. Deadline (Đặt ở cuối trang theo yêu cầu) */}
              <section id="form-deadline-item" className="admin-surface p-5 sm:p-7 space-y-4">
                <header className="flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                    2.5
                  </span>
                  <h2 className="m-0 text-[17px] font-semibold text-slate-900">
                    Hạn nhận hồ sơ <span className="text-red-500 font-bold ml-1">*</span>
                  </h2>
                </header>

                <div className="max-w-md">
                  <Form.Item
                    name="deadline"
                    label="Hạn nhận hồ sơ"
                    rules={[{ required: true, message: 'Vui lòng chọn hạn nhận hồ sơ.' }]}
                    getValueProps={(val) => ({
                      value: val ? (dayjs.isDayjs(val) ? val : dayjs(val)) : null,
                    })}
                    normalize={(val) => (val ? val.format('YYYY-MM-DD') : null)}
                  >
                    <DatePicker
                      size="large"
                      className="w-full"
                      format="DD/MM/YYYY"
                      placeholder="Chọn ngày hết hạn nhận hồ sơ"
                      disabledDate={(cur) => cur && cur.isBefore(dayjs().startOf('day'))}
                    />
                  </Form.Item>
                </div>
              </section>

              {/* Bottom Step Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
                <Button size="large" onClick={() => setCurrentStep(0)}>
                  Quay lại
                </Button>
                <div className="flex items-center gap-2">
                  {draftButton()}
                  <Button
                    type="primary"
                    size="large"
                    className="!bg-blue-600 hover:!bg-blue-700 !text-white !rounded-lg !border-0 font-medium shadow-sm transition-all active:scale-[0.98] px-6"
                    onClick={handleNext}
                  >
                    Tiếp tục
                  </Button>
                </div>
              </div>
            </div>

            {/* ═════════════════════════════════════════════════════════════════
                BƯỚC 3: NHU CẦU VÀ CHI PHÍ (ĐỘNG THEO DỊCH VỤ)
                ═════════════════════════════════════════════════════════════════ */}
            <div className={currentStep === 2 ? 'space-y-5' : 'hidden'}>
              {/* Fallback if user somehow reached Step 3 without selecting service */}
              {!effectiveCode && (
                <section className="admin-surface p-8 text-center space-y-4">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600 mb-2">
                    <ExclamationCircleOutlined className="text-2xl" />
                  </div>
                  <h3 className="m-0 text-[18px] font-bold text-slate-900">Vui lòng chọn loại dịch vụ ở Bước 1 trước</h3>
                  <p className="m-0 max-w-md mx-auto text-sm text-slate-600 leading-relaxed">
                    Gói đăng tin, số lượng hồ sơ và cách tính phí sẽ được hiển thị theo dịch vụ bạn chọn.
                  </p>
                  <Button
                    type="primary"
                    size="large"
                    className="client-cta px-8 mt-2"
                    onClick={() => setCurrentStep(0)}
                  >
                    Quay lại Bước 1: Chọn loại dịch vụ
                  </Button>
                </section>
              )}

              {/* Case 1: CV_APPLICATION */}
              {effectiveCode === 'CV_APPLICATION' && (
                <section className="admin-surface p-5 sm:p-7 space-y-6">
                  <header>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                        3
                      </span>
                      <h2 className="m-0 text-[18px] font-semibold text-slate-900">
                        Chọn gói đăng tin tuyển dụng <span className="text-red-500 font-bold ml-1">*</span>
                      </h2>
                    </div>
                    <p className="m-0 text-[13.5px] text-slate-600">
                      Chọn gói dịch vụ hiển thị phù hợp với nhu cầu tiếp cận ứng viên. Bạn thanh toán <b>sau khi tin được duyệt</b>.
                    </p>
                  </header>

                  <Form.Item name="postingPackage" className="mb-0">
                    <div className="grid gap-4 md:grid-cols-3">
                      {packageCards.length === 0 && (
                        <Alert type={postingPackages.isError ? 'error' : 'info'} showIcon className="md:col-span-3"
                          message={postingPackages.isError ? 'Không tải được danh sách gói đăng tin' : 'Đang tải gói đăng tin...'} />
                      )}
                      {packageCards.map((pkg) => {
                        const isPkgSelected = (watched.postingPackage || 'STANDARD') === pkg.key;
                        const isBlocked = pkg.key === 'FREE' && freeBlocked;
                        const choose = () => !isBlocked && form.setFieldValue('postingPackage', pkg.key);
                        return (
                          <div
                            key={pkg.key}
                            role="button"
                            tabIndex={isBlocked ? -1 : 0}
                            aria-disabled={isBlocked}
                            onClick={choose}
                            onKeyDown={(e) => e.key === 'Enter' && choose()}
                            className={`relative flex flex-col justify-between rounded-2xl border-2 border-solid p-5 text-left transition-all ${isBlocked ? 'cursor-not-allowed opacity-60 border-slate-200 bg-slate-50' : 'cursor-pointer'
                              } ${isBlocked
                                ? ''
                                : isPkgSelected
                                  ? 'border-[color:var(--console-accent)] bg-[color:var(--console-accent-soft)]/40 shadow-md ring-2 ring-[color:var(--console-accent)]/20'
                                  : 'border-slate-200 bg-white hover:border-slate-300'
                              }`}
                          >
                            <div>
                              {pkg.tag && (
                                <div className="absolute -top-3 right-4">
                                  <span className="rounded-full bg-[color:var(--console-accent-strong)] px-3 py-0.5 text-xs font-semibold text-white shadow-sm">
                                    {pkg.tag}
                                  </span>
                                </div>
                              )}

                              <div className="flex items-center justify-between mb-2">
                                <span className="font-bold text-slate-900 text-[16px]">{pkg.name}</span>
                                <Radio checked={isPkgSelected} className="pointer-events-none" />
                              </div>

                              <div className="my-3 pb-3 border-0 border-b border-solid border-slate-200">
                                <div className="text-[24px] font-extrabold text-slate-900">{pkg.priceText}</div>
                                <div className="text-xs text-slate-600">Thời hạn {pkg.days} ngày{pkg.maxCandidates > 0 ? ` · Tối đa ${pkg.maxCandidates} hồ sơ` : ''}</div>
                              </div>

                              {isBlocked && freeBlockedReason && (
                                <div role="note" className="mb-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900">
                                  Chưa dùng được gói này: {freeBlockedReason}
                                </div>
                              )}
                              <ul className="m-0 p-0 list-none space-y-2 text-[12.5px] text-slate-700">
                                {pkg.features.map((feat, idx) => (
                                  <li key={idx} className="flex items-start gap-2">
                                    <CheckCircleOutlined className="text-emerald-600 mt-0.5 shrink-0" />
                                    <span>{feat}</span>
                                  </li>
                                ))}
                              </ul>
                            </div>

                            <div className="mt-5 text-center">
                              <Button
                                type={isPkgSelected ? 'primary' : 'default'}
                                disabled={isBlocked}
                                block
                                className={isPkgSelected ? 'client-cta' : ''}
                              >
                                {isBlocked ? 'Chưa đủ điều kiện' : isPkgSelected ? 'Đang chọn gói này' : 'Chọn gói'}
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </Form.Item>

                  <Alert
                    type="info"
                    showIcon
                    icon={<InfoCircleOutlined />}
                    message="Quy tắc thanh toán gói đăng tin"
                    description="Với dịch vụ Nhận hồ sơ ứng tuyển, giá dịch vụ được công khai và không cần đề xuất thêm. Yêu cầu thanh toán được tạo sau khi HR Connect duyệt tin."
                  />
                </section>
              )}

              {/* Case 2: CV_SOURCING */}
              {effectiveCode === 'CV_SOURCING' && (
                <section className="admin-surface p-5 sm:p-7 space-y-6">
                  <header>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                        3
                      </span>
                      <h2 className="m-0 text-[18px] font-semibold text-slate-900">Nhu cầu cung cấp hồ sơ</h2>
                    </div>
                    <p className="m-0 text-[13.5px] text-slate-600">
                      Cho biết số lượng hồ sơ cần nhận và mức phí đề xuất (nếu có).
                    </p>
                  </header>

                  {/* Target CV Count (Required) */}
                  <div id="form-cv-count-item" className="rounded-2xl border border-solid border-slate-200 bg-slate-50/60 p-5">
                    <div className="mb-2">
                      <label className="text-sm font-bold text-slate-900">
                        Số lượng hồ sơ <span className="text-red-500 font-bold">*</span>
                      </label>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <Form.Item
                        name="targetCandidateCount"
                        rules={[
                          { required: true, message: 'Vui lòng nhập số hồ sơ muốn nhận.' },
                          { type: 'number', min: 1, max: 1000, message: 'Số lượng từ 1 đến 1000 hồ sơ.' },
                        ]}
                        className="mb-0 w-full max-w-[220px]"
                      >
                        <InputNumber
                          size="large"
                          min={1}
                          max={1000}
                          className="w-full"
                          placeholder="Ví dụ: 10"
                        />
                      </Form.Item>
                      <span className="whitespace-nowrap text-sm font-medium text-slate-600">hồ sơ</span>
                    </div>
                  </div>

                  {/* Proposed Fee Block */}
                  <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-5 sm:p-6 space-y-4">
                    <div>
                      <h3 className="m-0 text-[16px] font-bold text-slate-900">Mức phí đề xuất</h3>
                    </div>

                    <div className="grid items-start gap-4 md:grid-cols-2">
                      <Form.Item label="Phí đề xuất / hồ sơ" className="mb-0">
                        <div className="flex items-center gap-2.5">
                          <Form.Item
                            name="sourcingPricePerCv"
                            className="mb-0 min-w-0 flex-1"
                            rules={[{ type: 'number', min: 0, message: 'Không được âm.' }]}
                          >
                            <InputNumber<number>
                              size="large"
                              {...moneyInputProps}
                              placeholder="Ví dụ: 500.000"
                            />
                          </Form.Item>
                          <span className="whitespace-nowrap text-sm font-medium text-slate-600">₫ / hồ sơ</span>
                        </div>
                      </Form.Item>

                      {/* Quick Estimated Calculation */}
                      <div className="rounded-xl border border-solid border-slate-100 bg-slate-50 p-3.5 flex flex-col justify-center">
                        <span className="text-xs text-slate-600">Ước tính tổng chi phí đề xuất:</span>
                        <span className="text-lg font-bold text-[color:var(--console-accent-strong)] mt-0.5">
                          {watched.targetCandidateCount && watched.sourcingPricePerCv
                            ? `${(watched.targetCandidateCount * watched.sourcingPricePerCv).toLocaleString('vi-VN')} ₫`
                            : 'Chưa có đề xuất'}
                        </span>
                        <span className="text-[11px] text-slate-500 mt-1">
                          Tiền đặt cọc và mức phí chính thức sẽ được xác nhận trong thỏa thuận dịch vụ.
                        </span>
                      </div>
                    </div>

                    <Form.Item
                      name="termsNote"
                      label="Ghi chú đề xuất"
                      className="mb-0"
                      rules={[{ max: 1000, message: 'Tối đa 1000 ký tự.' }]}
                    >
                      <Input.TextArea
                        rows={3}
                        placeholder="Ví dụ: Mong muốn nhận đợt 1 trong 5 ngày đầu tiên, ưu tiên ứng viên có thể phỏng vấn ngay..."
                      />
                    </Form.Item>
                  </div>
                </section>
              )}

              {/* Case 3: HEADHUNT_COD */}
              {effectiveCode === 'HEADHUNT_COD' && (
                <section className="admin-surface p-5 sm:p-7 space-y-6">
                  <header>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                        3
                      </span>
                      <h2 className="m-0 text-[18px] font-semibold text-slate-900">Điều khoản dịch vụ tuyển dụng</h2>
                    </div>
                    <p className="m-0 text-[13.5px] text-slate-600">
                      Phí dịch vụ tính theo mức lương thực tế khi ứng viên nhận việc. Bạn có thể đề xuất các điều khoản bên dưới.
                    </p>
                  </header>

                  {/* Proposed Fee Block */}
                  <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-5 sm:p-6 space-y-5">
                    <div>
                      <h3 className="m-0 text-[16px] font-bold text-slate-900">Mức phí đề xuất</h3>
                    </div>

                    {/* Fee Multiplier, Warranty Days & Payment Due Days — horizontal row, auto-wraps on smaller screens */}
                    <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
                      <Form.Item label="Phí tuyển thành công" className="mb-0 shrink-0">
                        <div className="flex items-center gap-2.5">
                          <Form.Item
                            name="feeMultiplier"
                            className="mb-0 w-[145px] shrink-0"
                            rules={[{ type: 'number', min: 0.1, max: 10, message: 'Từ 0.1 đến 10 tháng.' }]}
                          >
                            <NumericComboInput
                              allowDecimal
                              placeholder="Chọn hoặc nhập"
                              options={HEADHUNT_FEE_OPTIONS}
                            />
                          </Form.Item>
                          <span className="whitespace-nowrap text-sm font-medium text-slate-600">tháng lương</span>
                        </div>
                      </Form.Item>

                      <Form.Item label="Thời hạn bảo hành" className="mb-0 shrink-0">
                        <div className="flex items-center gap-2.5">
                          <Form.Item
                            name="warrantyDays"
                            className="mb-0 w-[145px] shrink-0"
                            rules={[{ type: 'number', min: 1, max: 365, message: 'Từ 1 đến 365 ngày.' }]}
                          >
                            <NumericComboInput
                              placeholder="Chọn hoặc nhập"
                              options={WARRANTY_DAY_OPTIONS}
                            />
                          </Form.Item>
                          <span className="whitespace-nowrap text-sm font-medium text-slate-600">ngày</span>
                        </div>
                      </Form.Item>

                      <Form.Item label="Hạn thanh toán" className="mb-0 shrink-0">
                        <div className="flex items-center gap-2.5">
                          <Form.Item
                            name="paymentDueDays"
                            className="mb-0 w-[145px] shrink-0"
                            rules={[{ type: 'number', min: 1, max: 120, message: 'Từ 1 đến 120 ngày.' }]}
                          >
                            <NumericComboInput
                              placeholder="Chọn hoặc nhập"
                              options={PAYMENT_DUE_DAY_OPTIONS}
                            />
                          </Form.Item>
                          <span className="whitespace-nowrap text-sm font-medium text-slate-600">ngày kể từ ngày ứng viên đi làm</span>
                        </div>
                      </Form.Item>
                    </div>

                    <Form.Item
                      name="termsNote"
                      label="Ghi chú đề xuất"
                      className="mb-0"
                      rules={[{ max: 1000, message: 'Tối đa 1000 ký tự.' }]}
                    >
                      <Input.TextArea
                        rows={3}
                        placeholder="Ví dụ: Tuyển 2 người cùng vị trí, mong muốn hạn thanh toán dài hơn..."
                      />
                    </Form.Item>
                  </div>
                </section>
              )}

              {/* Bottom Step Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
                <Button size="large" onClick={() => setCurrentStep(1)}>
                  Quay lại
                </Button>
                <div className="flex items-center gap-2">
                  {draftButton()}
                  <Button
                    type="primary"
                    size="large"
                    className="!bg-blue-600 hover:!bg-blue-700 !text-white !rounded-lg !border-0 font-medium shadow-sm transition-all active:scale-[0.98] px-6"
                    onClick={handleNext}
                  >
                    Tiếp tục
                  </Button>
                </div>
              </div>
            </div>

            {/* ═════════════════════════════════════════════════════════════════
                BƯỚC 4: XEM LẠI VÀ GỬI DUYỆT (TỔNG HỢP)
                ═════════════════════════════════════════════════════════════════ */}
            <div className={currentStep === 3 ? 'space-y-5' : 'hidden'}>
              {/* 1. Job Description Summary */}
              <section className="admin-surface p-5 sm:p-7 space-y-5">
                <div className="flex items-center justify-between border-0 border-b border-solid border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--console-accent-soft)] text-xs font-bold text-[color:var(--console-accent-strong)]">
                      4.1
                    </span>
                    <h2 className="m-0 text-[17px] font-semibold text-slate-900">Thông tin tin tuyển dụng</h2>
                  </div>
                  <Button
                    type="link"
                    icon={<EditOutlined />}
                    onClick={() => goToStep(1)}
                    className="text-sm font-medium"
                  >
                    Sửa thông tin công việc
                  </Button>
                </div>

                <div>
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    {effectiveCode && (
                      <Tag color={SERVICE_META[effectiveCode]?.color} className="m-0 font-medium text-xs">
                        {SERVICE_TYPE_LABEL[effectiveCode]?.label}
                      </Tag>
                    )}
                    {watched.employmentType && (
                      <Tag className="m-0 text-xs">
                        {EMPLOYMENT_TYPE_LABEL[watched.employmentType]}
                      </Tag>
                    )}
                    {watched.workMode && (
                      <Tag color="cyan" className="m-0 text-xs">
                        {WORK_MODE_LABEL[watched.workMode]}
                      </Tag>
                    )}
                  </div>

                  <h3 className="m-0 text-[20px] font-bold text-slate-900">
                    {watched.title?.trim() || 'Chưa đặt tên vị trí'}
                  </h3>

                  <div className="mt-3 grid gap-2 sm:grid-cols-2 text-[13.5px] text-slate-700 bg-slate-50 p-4 rounded-xl border border-solid border-slate-100">
                    <div className="flex items-center gap-2">
                      <WalletOutlined className="text-slate-400" />
                      <span>Mức lương: <b>{salaryText(watched)}</b></span>
                    </div>
                    <div className="flex items-center gap-2">
                      <TeamOutlined className="text-slate-400" />
                      <span>Số lượng tuyển: <b>{watched.quantity ?? 1} người</b></span>
                    </div>
                    <div className="flex items-start gap-2">
                      <EnvironmentOutlined className="text-slate-400 mt-0.5 shrink-0" />
                      <div className="flex-1">
                        <span>Địa điểm: </span>
                        {watched.location?.trim() ? (
                          watched.location.includes('; ') ? (
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              {watched.location.split('; ').map((loc, i) => (
                                <Tag key={i} className="m-0 text-xs text-slate-700 bg-slate-100 border-slate-200">
                                  {loc}
                                </Tag>
                              ))}
                            </div>
                          ) : (
                            <b>{watched.location.trim()}</b>
                          )
                        ) : (
                          <span className="text-slate-400">Chưa cập nhật</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400 font-bold">📅</span>
                      <span>Hạn nộp: {watched.deadline || 'Không giới hạn'}</span>
                    </div>
                  </div>
                </div>

                {watched.description?.trim() && (
                  <div>
                    <div className="font-semibold text-slate-900 text-sm mb-1">Mô tả công việc:</div>
                    <div className="whitespace-pre-line text-sm text-slate-700 bg-slate-50/60 p-3.5 rounded-xl border border-solid border-slate-100">
                      {renderFormattedMultilineText(watched.description)}
                    </div>
                  </div>
                )}

                {watched.benefits?.trim() && (
                  <div>
                    <div className="font-semibold text-slate-900 text-sm mb-1">Quyền lợi:</div>
                    <div className="whitespace-pre-line text-sm text-slate-700 bg-slate-50/60 p-3.5 rounded-xl border border-solid border-slate-100">
                      {renderFormattedMultilineText(watched.benefits)}
                    </div>
                  </div>
                )}

                {/* Requirements List */}
                {(watched.requirements ?? []).filter((r) => r.content?.trim()).length > 0 && (
                  <div>
                    <div className="font-semibold text-slate-900 text-sm mb-2">Yêu cầu ứng viên:</div>
                    <ul className="m-0 pl-0 list-none space-y-1.5 text-sm text-slate-700">
                      {[...(watched.requirements ?? [])]
                        .filter((r) => r.content?.trim())
                        .sort((a, b) => {
                          if (a.requirementType === 'MUST_HAVE' && b.requirementType !== 'MUST_HAVE') return -1;
                          if (a.requirementType !== 'MUST_HAVE' && b.requirementType === 'MUST_HAVE') return 1;
                          return 0;
                        })
                        .map((r, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <CheckCircleFilled
                              className={r.requirementType === 'MUST_HAVE' ? 'text-emerald-600 mt-1' : 'text-slate-400 mt-1'}
                            />
                            <div>
                              <span className={`whitespace-pre-line break-words ${r.requirementType === 'MUST_HAVE' ? 'font-medium text-slate-900' : 'text-slate-700'}`}>
                                {formatMultilineText(r.content)}
                              </span>
                              <span className="ml-2 text-xs text-slate-500">
                                ({r.requirementType === 'MUST_HAVE' ? 'Bắt buộc' : 'Ưu tiên'}
                                {r.category ? ` · ${REQUIREMENT_CATEGORY_OPTIONS.find((o) => o.value === r.category)?.label ?? r.category}` : ''})
                              </span>
                            </div>
                          </li>
                        ))}
                    </ul>
                  </div>
                )}

                {/* Skills tags */}
                {(watched.skills ?? []).length > 0 && (
                  <div>
                    <div className="font-semibold text-slate-900 text-sm mb-1.5">Kỹ năng yêu cầu:</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(watched.skills ?? []).map((skill, idx) => (
                        <Tag key={idx} color="processing" className="m-0">
                          {skill}
                        </Tag>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {/* 2. Commercial Terms Summary Block (Về chi phí) */}
              <section className="rounded-2xl border-2 border-solid border-[color:var(--console-accent)] bg-emerald-50/20 p-5 sm:p-7 space-y-4 shadow-sm">
                <div className="flex items-center justify-between border-0 border-b border-solid border-emerald-100 pb-3">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[color:var(--console-accent)] text-white">
                      <WalletOutlined />
                    </div>
                    <h2 className="m-0 text-[18px] font-bold text-slate-900">Về chi phí</h2>
                  </div>
                  <Button
                    type="link"
                    icon={<EditOutlined />}
                    onClick={() => goToStep(2)}
                    className="text-sm font-medium"
                  >
                    Sửa chi phí
                  </Button>
                </div>

                {/* Fallback if no service selected */}
                {!effectiveCode && (
                  <Empty
                    description="Chưa chọn loại dịch vụ tuyển dụng"
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                  />
                )}

                {/* CV_APPLICATION Summary */}
                {effectiveCode === 'CV_APPLICATION' && (
                  <div className="space-y-3">
                    <div className="rounded-xl bg-white p-4 border border-solid border-slate-200">
                      <div className="text-base font-bold text-slate-900">
                        {selectedPkg ? `${selectedPkg.name}: ${selectedPkg.priceText} / ${selectedPkg.days} ngày` : 'Chưa tải được gói đăng tin'}
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-emerald-800 m-0">
                        Bạn thanh toán <b>sau khi tin được duyệt</b>.
                      </p>
                    </div>
                    <div className="space-y-1 text-xs text-slate-600 leading-relaxed">
                      <p className="m-0">Dịch vụ đăng tin áp dụng theo bảng giá công khai.</p>
                      <p className="m-0">Sau khi HR Connect duyệt tin, doanh nghiệp sẽ nhận thông báo thanh toán để công khai tin tuyển dụng.</p>
                    </div>
                  </div>
                )}

                {/* CV_SOURCING Summary */}
                {effectiveCode === 'CV_SOURCING' && (
                  <div className="space-y-3">
                    <div className="rounded-xl bg-white p-4 border border-solid border-slate-200 space-y-2">
                      <div className="space-y-1 text-sm text-slate-800 leading-relaxed">
                        <p className="m-0">Bạn muốn nhận <b>{watched.targetCandidateCount ?? '—'} hồ sơ</b>.</p>
                        <p className="m-0">Mức phí cho mỗi hồ sơ và khoản đặt cọc sẽ được chuyên viên HR Connect xác nhận trước khi đăng tin.</p>
                      </div>
                      {watched.sourcingPricePerCv ? (
                        <div className="pt-2 border-0 border-t border-solid border-slate-100">
                          <span className="text-sm text-slate-900">
                            Bạn đề xuất: <b>{watched.sourcingPricePerCv.toLocaleString('vi-VN')}đ / hồ sơ</b>.
                          </span>
                          {watched.targetCandidateCount && (
                            <div className="text-xs text-slate-600 mt-0.5">
                              Tổng chi phí đề xuất ước tính: <b>{(watched.targetCandidateCount * watched.sourcingPricePerCv).toLocaleString('vi-VN')}đ</b>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="pt-2 border-0 border-t border-solid border-slate-100 text-xs text-slate-500 italic">
                          Bạn không đề xuất mức phí cụ thể. Chuyên viên HR Connect sẽ liên hệ tư vấn mức phí theo tiêu chuẩn ngành.
                        </div>
                      )}
                      {watched.termsNote?.trim() && (
                        <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-solid border-slate-100">
                          <b>Ghi chú đề xuất:</b> {watched.termsNote}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* HEADHUNT_COD Summary */}
                {effectiveCode === 'HEADHUNT_COD' && (
                  <div className="space-y-3">
                    <div className="rounded-xl bg-white p-4 border border-solid border-slate-200 space-y-2">
                      <div className="space-y-1 text-sm text-slate-800 leading-relaxed">
                        <p className="m-0">Phí dịch vụ được tính khi ứng viên bắt đầu đi làm, dựa trên mức lương chính thức.</p>
                        <p className="m-0">Chuyên viên HR Connect sẽ liên hệ để thống nhất mức phí, thời gian tuyển thay thế và hạn thanh toán trước khi đăng tin.</p>
                      </div>
                      {watched.feeMultiplier != null || watched.warrantyDays != null || watched.paymentDueDays != null ? (
                        <div className="pt-2 border-0 border-t border-solid border-slate-100 space-y-1.5 text-sm text-slate-800">
                          {watched.feeMultiplier != null && (
                            <div>
                              Bạn đề xuất: <b className="text-slate-900">{watched.feeMultiplier} tháng lương</b>.
                            </div>
                          )}
                          {watched.warrantyDays != null && (
                            <div>
                              Thời gian bảo hành đề xuất: <b className="text-slate-900">{watched.warrantyDays} ngày</b>.
                            </div>
                          )}
                          {watched.paymentDueDays != null && (
                            <div>
                              Hạn thanh toán đề xuất: <b className="text-slate-900">{watched.paymentDueDays} ngày</b> sau khi nhận việc.
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="pt-2 border-0 border-t border-solid border-slate-100 text-xs text-slate-500 italic">
                          Bạn không đề xuất mức phí cụ thể. Mức phí và các điều khoản bảo hành sẽ được HR Connect thống nhất chi tiết qua email hoặc hợp đồng.
                        </div>
                      )}
                      {watched.termsNote?.trim() && (
                        <div className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-solid border-slate-100">
                          <b>Ghi chú đề xuất:</b> {watched.termsNote}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {/* Bottom Step Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
                <Button size="large" onClick={() => setCurrentStep(2)}>
                  Quay lại
                </Button>
                <div className="flex items-center gap-2">
                  {draftButton()}
                  {submitButton()}
                </div>
              </div>
            </div>
          </Form>
        </div>

        {/* ── Side Rail (Sticky Progress & Preview & Actions) ────────────────────────── */}
        <aside
          aria-label="Tiến độ và xem trước"
          className="lg:sticky lg:top-20 lg:self-start lg:max-h-[calc(100vh-6rem)] lg:flex lg:flex-col gap-3"
        >
          {/* Scrollable checklist and candidate preview */}
          <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1 pb-1">
            {/* Progress & Checklist Card */}
            <div className="admin-surface p-5">
              <div className="flex items-center gap-4">
                <Progress
                  type="circle"
                  percent={percent}
                  size={64}
                  strokeColor="var(--console-accent)"
                  format={(p) => <span className="text-sm font-bold text-slate-900">{p}%</span>}
                />
                <div>
                  <div className="text-[15px] font-semibold text-slate-900">
                    {ready ? 'Sẵn sàng gửi duyệt' : 'Mức độ hoàn thiện'}
                  </div>
                  <div className="text-[13px] text-slate-600">
                    {doneCount}/{checklist.length} mục cần khi gửi duyệt
                  </div>
                </div>
              </div>

              <ul className="m-0 mt-4 list-none space-y-1 p-0">
                {checklist.map((c, idx) => (
                  <li key={c.label}>
                    <button
                      type="button"
                      onClick={() => goToStep(c.step, c.field)}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-[13.5px] transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                    >
                      {c.done ? (
                        <CheckCircleFilled className="text-emerald-600 text-sm shrink-0" aria-label="Đã xong" />
                      ) : (
                        <span className="w-4 h-4 rounded-full border border-slate-300 text-slate-400 text-[10px] font-medium flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                      )}
                      <span className={c.done ? 'text-slate-500 line-through decoration-slate-300' : 'text-slate-700'}>
                        {c.label}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            {/* Candidate-Facing Preview */}
            <div className="admin-surface overflow-hidden">
              <div className="border-0 border-b border-solid border-slate-100 px-5 py-3 text-xs font-semibold uppercase tracking-[0.08em] text-slate-500">
                Xem trước tin tuyển dụng
              </div>
              <div className="p-5">
                <div className="text-[16px] font-semibold leading-snug text-slate-900">
                  {watched.title?.trim() || 'Tên vị trí tuyển dụng'}
                </div>
                <div className="mt-3 space-y-1.5 text-[13.5px] text-slate-700">
                  <div className="flex items-center gap-2">
                    <WalletOutlined className="text-slate-400" aria-hidden />
                    <span className="font-medium text-[color:var(--console-accent-strong)]">{salaryText(watched)}</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <EnvironmentOutlined className="text-slate-400 mt-0.5 shrink-0" aria-hidden />
                    <div className="flex-1">
                      {watched.location?.trim() ? (
                        watched.location.includes('; ') ? (
                          <div className="flex flex-wrap gap-1.5">
                            {watched.location.split('; ').map((loc, i) => (
                              <Tag key={i} className="m-0 text-xs bg-slate-100 border-slate-200 text-slate-700">
                                {loc}
                              </Tag>
                            ))}
                          </div>
                        ) : (
                          <span>{watched.location.trim()}</span>
                        )
                      ) : (
                        <span>Địa điểm làm việc</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <TeamOutlined className="text-slate-400" aria-hidden />
                    {watched.employmentType ? EMPLOYMENT_TYPE_LABEL[watched.employmentType] : 'Loại hình'} ·{' '}
                    {watched.workMode ? WORK_MODE_LABEL[watched.workMode] : 'Hình thức'} ·{' '}
                    {watched.quantity ?? 1} người
                  </div>
                </div>
                {effectiveCode && (
                  <span className="mt-3 inline-block rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                    {SERVICE_TYPE_LABEL[effectiveCode]?.label}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Desktop Save Actions - Cố định trên màn hình */}
          {editable && (
            <div className="hidden shrink-0 space-y-2 lg:block rounded-2xl border border-solid border-slate-200 bg-white/95 p-3 shadow-xs backdrop-blur">
              {submitButton(true)}
              <div className="grid grid-cols-2 gap-2">
                {draftButton(true)}
                <Button size="large" block onClick={() => navigate('/client/jobs')} disabled={saving !== null}>
                  Hủy
                </Button>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Fixed action bar on small screens */}
      {editable && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-0 border-t border-solid border-slate-200 bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-[640px] items-center gap-2">
            <div className="mr-auto text-xs text-slate-600">
              <b className="text-slate-900">{percent}%</b> hoàn thiện
            </div>
            {draftButton()}
            {submitButton()}
          </div>
        </div>
      )}
    </div>
  );
};

export default JobFormPage;
