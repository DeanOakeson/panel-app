import type { FirstSubmission } from "@/app/components/Types";
import { isLateForStudent } from "@/lib/submissionException";

type StoredAttempt = Record<string, unknown>;

/** Returns an attempt's submittedAt as a time, or null when it has no valid one. */
function attemptTime(attempt: StoredAttempt): number | null {
  if (typeof attempt.submittedAt !== "string") return null;

  const time = Date.parse(attempt.submittedAt);

  return Number.isFinite(time) ? time : null;
}

/**
 * Returns whether a stored submission doc already holds its first-submission
 * record, both fields with the right types.
 */
export function hasStoredFirstSubmission(
  stored: StoredAttempt | null | undefined
): boolean {
  return (
    typeof stored?.firstSubmittedAt === "string" &&
    typeof stored.firstSubmissionLate === "boolean"
  );
}

/**
 * Returns a stored submission doc's first-submission record. Uses the stored
 * fields when the doc has them. Otherwise uses the earliest history entry
 * with a file and a valid submittedAt, or the doc's own attempt when the
 * history has none. An attempt with no stored `isLate` is measured against
 * `classDueDate`. Returns null when the doc holds no attempt.
 */
export function readFirstSubmission(
  stored: StoredAttempt | null | undefined,
  classDueDate: unknown
): FirstSubmission | null {
  if (!stored) return null;

  if (hasStoredFirstSubmission(stored)) {
    return {
      firstSubmittedAt: stored.firstSubmittedAt as string,
      firstSubmissionLate: stored.firstSubmissionLate as boolean,
    };
  }

  const history: StoredAttempt[] = Array.isArray(stored.submissionHistory)
    ? stored.submissionHistory.filter(
        (entry): entry is StoredAttempt =>
          typeof entry?.filePath === "string" && attemptTime(entry) !== null
      )
    : [];

  const oldest = history.reduce<StoredAttempt | null>(
    (earliest, entry) =>
      earliest && attemptTime(earliest)! <= attemptTime(entry)! ? earliest : entry,
    null
  );
  const attempt = oldest ?? (attemptTime(stored) !== null ? stored : null);

  if (!attempt) return null;

  const submittedAt = attempt.submittedAt as string;

  return {
    firstSubmittedAt: submittedAt,
    firstSubmissionLate:
      typeof attempt.isLate === "boolean"
        ? attempt.isLate
        : isLateForStudent(submittedAt, classDueDate),
  };
}

/**
 * Returns whether a first-submission record tells the professor something the
 * current attempt's own time and Late badge do not: an earlier attempt, or a
 * lateness that differs from the one shown for the same attempt.
 */
export function differsFromCurrentAttempt(
  first: { firstSubmittedAt: string | null; firstSubmissionLate: boolean | null },
  current: { submittedAt: string; isLate?: boolean }
): boolean {
  if (!first.firstSubmittedAt) return false;

  return (
    first.firstSubmittedAt !== current.submittedAt ||
    first.firstSubmissionLate !== (current.isLate === true)
  );
}
