import assert from "node:assert/strict";
import test from "node:test";
import { MAX_FEEDBACK_LENGTH, cleanFeedback } from "../functions/api/feedback.js";

test("feedback is trimmed, keeps its line breaks, and refuses empty or long messages", () => {
  assert.equal(cleanFeedback("  more games\r\nplease  "), "more games\nplease");
  assert.throws(() => cleanFeedback("   "), { code: "empty_feedback" });
  assert.throws(() => cleanFeedback(undefined), { code: "empty_feedback" });
  assert.equal(cleanFeedback("x".repeat(MAX_FEEDBACK_LENGTH)).length, MAX_FEEDBACK_LENGTH);
  assert.throws(() => cleanFeedback("x".repeat(MAX_FEEDBACK_LENGTH + 1)), { code: "feedback_too_long" });
});
