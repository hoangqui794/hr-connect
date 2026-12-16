import React from 'react';
import { renderHook, act } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hasInterviewStarted,
  isInterviewInProgress,
  isInterviewOverdue,
  msUntilNextInterviewBoundary,
  useInterviewNow,
  useNow,
} from './interviewTiming';

describe('interviewTiming', () => {
  const now = dayjs('2026-11-13T14:00:00+07:00');

  it('detects when a scheduled interview has reached its start time', () => {
    expect(hasInterviewStarted({ status: 'SCHEDULED', scheduledAt: '2026-11-13T14:15:00+07:00', durationMinutes: 60 }, now)).toBe(false);
    expect(hasInterviewStarted({ status: 'SCHEDULED', scheduledAt: '2026-11-13T14:00:00+07:00', durationMinutes: 60 }, now)).toBe(true);
    expect(hasInterviewStarted({ status: 'SCHEDULED', scheduledAt: '2026-11-13T13:50:00+07:00', durationMinutes: 60 }, now)).toBe(true);
  });

  it('marks an interview as in-progress while within its reserved duration window', () => {
    expect(isInterviewInProgress({ status: 'SCHEDULED', scheduledAt: '2026-11-13T14:10:00+07:00', durationMinutes: 60 }, now)).toBe(false);
    expect(isInterviewInProgress({ status: 'SCHEDULED', scheduledAt: '2026-11-13T13:50:00+07:00', durationMinutes: 60 }, now)).toBe(true);
    expect(isInterviewInProgress({ status: 'SCHEDULED', scheduledAt: '2026-11-13T13:00:00+07:00', durationMinutes: 60 }, now)).toBe(false);
  });

  it('waits until the scheduled interview window has ended before marking overdue', () => {
    expect(isInterviewOverdue({ status: 'SCHEDULED', scheduledAt: '2026-11-13T13:30:00+07:00', durationMinutes: 60 }, now)).toBe(false);
    expect(isInterviewOverdue({ status: 'SCHEDULED', scheduledAt: '2026-11-13T12:30:00+07:00', durationMinutes: 60 }, now)).toBe(true);
  });

  it('does not derive active or overdue states for interviews already resolved', () => {
    expect(hasInterviewStarted({ status: 'COMPLETED', scheduledAt: '2026-11-12T09:00:00+07:00', durationMinutes: 60 }, now)).toBe(false);
    expect(isInterviewInProgress({ status: 'NO_SHOW', scheduledAt: '2026-11-13T13:50:00+07:00', durationMinutes: 60 }, now)).toBe(false);
    expect(isInterviewOverdue({ status: 'COMPLETED', scheduledAt: '2026-11-12T09:00:00+07:00', durationMinutes: 60 }, now)).toBe(false);
    expect(isInterviewOverdue({ status: 'CANCELLED', scheduledAt: '2026-11-12T09:00:00+07:00', durationMinutes: 60 }, now)).toBe(false);
  });

  it('computes milliseconds until start and end boundaries for scheduled interviews', () => {
    expect(
      msUntilNextInterviewBoundary(
        { status: 'SCHEDULED', scheduledAt: '2026-11-13T14:00:30+07:00', durationMinutes: 60 },
        now
      )
    ).toBe(30_000);
    expect(
      msUntilNextInterviewBoundary(
        { status: 'SCHEDULED', scheduledAt: '2026-11-13T13:45:00+07:00', durationMinutes: 60 },
        now
      )
    ).toBe(45 * 60_000);
    expect(
      msUntilNextInterviewBoundary(
        { status: 'SCHEDULED', scheduledAt: '2026-11-13T12:00:00+07:00', durationMinutes: 60 },
        now
      )
    ).toBeNull();
    expect(
      msUntilNextInterviewBoundary(
        { status: 'COMPLETED', scheduledAt: '2026-11-13T14:30:00+07:00', durationMinutes: 60 },
        now
      )
    ).toBeNull();
  });
});

describe('useInterviewNow and useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('triggers a render right when a scheduled interview reaches its start boundary', () => {
    vi.setSystemTime(new Date('2026-11-13T13:59:45+07:00'));
    const interview = { status: 'SCHEDULED', scheduledAt: '2026-11-13T14:00:00+07:00', durationMinutes: 60 };

    const { result } = renderHook(() => useInterviewNow(interview, 60_000));
    expect(hasInterviewStarted(interview, result.current)).toBe(false);

    act(() => {
      vi.advanceTimersByTime(15_030);
    });

    expect(hasInterviewStarted(interview, result.current)).toBe(true);
    expect(isInterviewInProgress(interview, result.current)).toBe(true);
  });

  it('updates useNow at the configured polling interval', () => {
    vi.setSystemTime(new Date('2026-11-13T14:00:00+07:00'));
    const { result } = renderHook(() => useNow(10_000));
    const initialMs = result.current.valueOf();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(result.current.valueOf()).toBe(initialMs + 10_000);
  });
});
