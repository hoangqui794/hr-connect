import { useEffect, useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';

export interface InterviewTimingInput {
  status?: string | null;
  scheduledAt?: string | null;
  durationMinutes?: number | null;
}

/**
 * Checks whether a scheduled interview has reached or passed its start time.
 * Once started, the Client may immediately record the result or mark no-show
 * (matching backend validation ScheduledAt <= UtcNow), even if the interview
 * finishes earlier than its reserved duration slot.
 */
export const hasInterviewStarted = (
  interview?: InterviewTimingInput | null,
  now: Dayjs = dayjs()
) => {
  if (String(interview?.status ?? '').toUpperCase() !== 'SCHEDULED' || !interview?.scheduledAt) {
    return false;
  }

  const scheduledAt = dayjs(interview.scheduledAt);
  if (!scheduledAt.isValid()) return false;

  return scheduledAt.isBefore(now) || scheduledAt.isSame(now);
};

/**
 * An interview remains active while its scheduled time window is still open.
 * After that window, the UI asks the Client to record the real outcome; the
 * persisted status is deliberately left unchanged until an explicit action.
 */
export const isInterviewOverdue = (
  interview?: InterviewTimingInput | null,
  now: Dayjs = dayjs()
) => {
  if (String(interview?.status ?? '').toUpperCase() !== 'SCHEDULED' || !interview?.scheduledAt) {
    return false;
  }

  const scheduledAt = dayjs(interview.scheduledAt);
  if (!scheduledAt.isValid()) return false;

  const duration = Math.max(interview.durationMinutes ?? 60, 0);
  const scheduledEnd = scheduledAt.add(duration, 'minute');
  return scheduledEnd.isBefore(now) || scheduledEnd.isSame(now);
};

/**
 * Returns true while the current time falls inside the reserved interview slot
 * [scheduledAt, scheduledAt + durationMinutes). During this window the UI shows
 * an active "in progress" indicator instead of a premature overdue warning.
 */
export const isInterviewInProgress = (
  interview?: InterviewTimingInput | null,
  now: Dayjs = dayjs()
) => hasInterviewStarted(interview, now) && !isInterviewOverdue(interview, now);

const MAX_TIMEOUT_MS = 2_147_483_647;
const BOUNDARY_BUFFER_MS = 25;

/**
 * Returns milliseconds remaining until the next status transition of a scheduled interview
 * (start time, or end of duration window), or null if no future transition exists.
 */
export const msUntilNextInterviewBoundary = (
  interview?: InterviewTimingInput | null,
  now: Dayjs = dayjs()
): number | null => {
  if (!interview?.scheduledAt || interview.status !== 'SCHEDULED') return null;
  const scheduledAt = dayjs(interview.scheduledAt);
  if (!scheduledAt.isValid()) return null;

  const nowMs = now.valueOf();
  const startMs = scheduledAt.valueOf();
  if (startMs > nowMs) {
    return startMs - nowMs;
  }

  const duration = Math.max(interview.durationMinutes ?? 60, 0);
  const endMs = scheduledAt.add(duration, 'minute').valueOf();
  if (endMs > nowMs) {
    return endMs - nowMs;
  }

  return null;
};

/** Reactive clock that ticks on a fixed interval so list badges stay fresh without reload. */
export const useNow = (intervalMs = 10_000): Dayjs => {
  const [now, setNow] = useState(() => dayjs());

  useEffect(() => {
    const id = window.setInterval(() => setNow(dayjs()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);

  return now;
};

/**
 * Reactive clock tuned for a single scheduled interview: polls lightly and schedules
 * an exact timeout at the interview's start/end boundary so controls update immediately.
 */
export const useInterviewNow = (
  interview?: InterviewTimingInput | null,
  intervalMs = 5_000
): Dayjs => {
  const [now, setNow] = useState(() => dayjs());
  const status = interview?.status;
  const scheduledAt = interview?.scheduledAt;
  const durationMinutes = interview?.durationMinutes;

  useEffect(() => {
    if (status !== 'SCHEDULED') return;
    const id = window.setInterval(() => setNow(dayjs()), intervalMs);
    return () => window.clearInterval(id);
  }, [status, intervalMs]);

  useEffect(() => {
    const ms = msUntilNextInterviewBoundary({ status, scheduledAt, durationMinutes }, dayjs());
    if (ms === null) return;
    const delay = Math.min(Math.max(ms + BOUNDARY_BUFFER_MS, 0), MAX_TIMEOUT_MS);
    const id = window.setTimeout(() => setNow(dayjs()), delay);
    return () => window.clearTimeout(id);
  }, [status, scheduledAt, durationMinutes, now]);

  return now;
};
