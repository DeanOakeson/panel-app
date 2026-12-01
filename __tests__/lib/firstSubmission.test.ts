import { describe, expect, it } from "vitest";
import {
  differsFromCurrentAttempt,
  hasStoredFirstSubmission,
  readFirstSubmission,
} from "@/lib/firstSubmission";

const dueDate = "2026-11-10";
const onTime = "2026-11-09T12:00:00.000Z";
const late = "2026-11-12T12:00:00.000Z";
const later = "2026-11-14T12:00:00.000Z";

/** Returns a stored history entry for a file submitted at `submittedAt`. */
function entry(submittedAt: string, isLate?: boolean) {
  return {
    filePath: `class-1/assignment-1/ada/${submittedAt}.pdf`,
    fileName: "work.pdf",
    submittedAt,
    status: "submitted",
    ...(isLate === undefined ? {} : { isLate }),
  };
}

describe("hasStoredFirstSubmission", () => {
  it("is true only when both fields are stored with the right types", () => {
    expect(hasStoredFirstSubmission({ firstSubmittedAt: onTime, firstSubmissionLate: false })).toBe(true);
    expect(hasStoredFirstSubmission({ firstSubmittedAt: onTime })).toBe(false);
    expect(hasStoredFirstSubmission({ firstSubmissionLate: true })).toBe(false);
    expect(hasStoredFirstSubmission({ firstSubmittedAt: onTime, firstSubmissionLate: "false" })).toBe(false);
    expect(hasStoredFirstSubmission(undefined)).toBe(false);
  });
});

describe("readFirstSubmission", () => {
  it("returns the stored fields, whatever the attempts say", () => {
    const stored = {
      ...entry(later, false),
      firstSubmittedAt: "2026-11-01T08:00:00.000Z",
      firstSubmissionLate: true,
      submissionHistory: [entry(late, false), entry(later, false)],
    };

    expect(readFirstSubmission(stored, dueDate)).toEqual({
      firstSubmittedAt: "2026-11-01T08:00:00.000Z",
      firstSubmissionLate: true,
    });
  });

  it("derives the record from the oldest history entry", () => {
    const stored = {
      ...entry(later, true),
      submissionHistory: [entry(onTime, false), entry(late, true), entry(later, true)],
    };

    expect(readFirstSubmission(stored, dueDate)).toEqual({
      firstSubmittedAt: onTime,
      firstSubmissionLate: false,
    });
  });

  it("picks the earliest entry by time, not by position", () => {
    const stored = {
      ...entry(later, true),
      submissionHistory: [entry(late, true), entry(onTime, false), entry(later, true)],
    };

    expect(readFirstSubmission(stored, dueDate)?.firstSubmittedAt).toBe(onTime);
  });

  it("ignores history entries without a file or a valid time", () => {
    const stored = {
      ...entry(later, true),
      submissionHistory: [
        { submittedAt: onTime, isLate: false },
        { ...entry(onTime, false), submittedAt: "not a date" },
        null,
        entry(late, true),
      ],
    };

    expect(readFirstSubmission(stored, dueDate)).toEqual({
      firstSubmittedAt: late,
      firstSubmissionLate: true,
    });
  });

  it("uses the doc's own attempt when it has no usable history", () => {
    expect(readFirstSubmission(entry(late, true), dueDate)).toEqual({
      firstSubmittedAt: late,
      firstSubmissionLate: true,
    });
    expect(readFirstSubmission({ ...entry(onTime, false), submissionHistory: [] }, dueDate)).toEqual({
      firstSubmittedAt: onTime,
      firstSubmissionLate: false,
    });
  });

  it("measures an attempt with no stored isLate against the class due date", () => {
    expect(readFirstSubmission(entry(late), dueDate)?.firstSubmissionLate).toBe(true);
    expect(readFirstSubmission(entry(onTime), dueDate)?.firstSubmissionLate).toBe(false);
    expect(
      readFirstSubmission({ ...entry(later), submissionHistory: [entry(late)] }, dueDate)
    ).toEqual({ firstSubmittedAt: late, firstSubmissionLate: true });
    expect(readFirstSubmission(entry(late), null)?.firstSubmissionLate).toBe(false);
    expect(readFirstSubmission(entry(late), "soon")?.firstSubmissionLate).toBe(false);
  });

  it("returns null for a doc that holds no attempt", () => {
    expect(readFirstSubmission(undefined, dueDate)).toBeNull();
    expect(readFirstSubmission({ studentId: "ada" }, dueDate)).toBeNull();
    expect(readFirstSubmission({ submittedAt: "not a date", submissionHistory: [] }, dueDate)).toBeNull();
  });
});

describe("differsFromCurrentAttempt", () => {
  it("is false when the current attempt is the first and its lateness matches", () => {
    expect(
      differsFromCurrentAttempt(
        { firstSubmittedAt: late, firstSubmissionLate: true },
        { submittedAt: late, isLate: true }
      )
    ).toBe(false);
    expect(
      differsFromCurrentAttempt(
        { firstSubmittedAt: onTime, firstSubmissionLate: false },
        { submittedAt: onTime }
      )
    ).toBe(false);
  });

  it("is true when the first attempt is an earlier one", () => {
    expect(
      differsFromCurrentAttempt(
        { firstSubmittedAt: onTime, firstSubmissionLate: false },
        { submittedAt: later, isLate: false }
      )
    ).toBe(true);
  });

  it("is true when the same attempt is stored late but shown on time", () => {
    expect(
      differsFromCurrentAttempt(
        { firstSubmittedAt: late, firstSubmissionLate: true },
        { submittedAt: late, isLate: false }
      )
    ).toBe(true);
  });

  it("is false without a record", () => {
    expect(
      differsFromCurrentAttempt(
        { firstSubmittedAt: null, firstSubmissionLate: null },
        { submittedAt: late, isLate: true }
      )
    ).toBe(false);
  });
});
